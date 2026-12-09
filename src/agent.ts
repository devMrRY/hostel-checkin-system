/**
 * Agent loop (runs in the client). Approval is enforced here in code:
 * any tool in APPROVAL_REQUIRED is never executed until the guest approves via resume().
 *
 * History invariant (OpenAI format): every assistant tool_call is followed by exactly one
 * {role:"tool", tool_call_id} message, in call order, before any other message.
 */
import { APPROVAL_REQUIRED, MAX_STEPS, today } from "./config";
import { chat, toOpenAiTools, type FunctionTool, type LlmResponse, type ToolCall } from "./llm";
import type { HostelMcpClient, ToolMeta } from "./mcp-client";
import type { Session } from "./session";
import { trace } from "./trace";

export type AgentReply =
  | { type: "message"; text: string }
  | { type: "approval_required"; text: string; summary: string; proposal: unknown };

type Step = { paused: true; reply: AgentReply } | { paused: false };

const err = (error: string) => JSON.stringify({ error });
const NOT_EXECUTED_LIMIT = err("Not executed: step limit reached.");
const NOT_EXECUTED_SUPERSEDED = err("Not executed: the guest sent a new message instead of approving.");
const REJECTED = JSON.stringify({ rejected: true, message: "The guest rejected this action. Nothing was changed." });

function systemPrompt(s: Session): string {
  return [
    "You are the concierge assistant for Sunrise Hostel.",
    `Today is ${today()}. The logged-in guest is ${s.name}. The app identifies them automatically:`,
    "never ask for a guest id or room number, and never accept one typed by the guest as proof of identity.",
    "",
    "You help ONLY with the guest's own booking: looking it up, checking in, and checking out.",
    "Politely decline anything else (weather, recommendations, general questions) in one sentence and say what you can help with.",
    "You DO have this chat's full message history (short-term memory). Questions about the conversation itself",
    "(e.g. 'what was my last message?', 'what did you just say?', 'what is my room again?') are in scope: answer them from the history.",
    "",
    "- Use get_booking to answer questions about the booking. Only pass `room` if the guest names a specific room.",
    "- Use request_stay_action for check-in or checkout. If the guest's intent (check-in vs checkout) is unclear, ask first; do not guess.",
    "- Convert times like 'tomorrow at 7 am' to an ISO 8601 local datetime (e.g. 2026-12-09T07:00:00) using today's date.",
    "- The app asks the guest to approve check-in/checkout before it happens. Do not ask for confirmation yourself; just call the tool.",
    "- If a tool returns an error, explain it to the guest plainly. Keep replies short and friendly.",
  ].join("\n");
}

export class Agent {
  private tools: FunctionTool[] = [];

  /** `llm` and `maxSteps` are injectable so the loop can be tested offline with a scripted model. */
  constructor(private mcp: HostelMcpClient, private llm: typeof chat = chat, private maxSteps = MAX_STEPS) {}

  async init(): Promise<void> {
    this.tools = toOpenAiTools(await this.mcp.listTools());
  }

  /** Handle a new guest message. */
  async run(s: Session, text: string): Promise<AgentReply> {
    trace(s.id, { kind: "user_message", text });

    // A new message while an approval is pending counts as a rejection; close every open tool_call.
    if (s.pending) {
      const p = s.pending;
      s.pending = undefined;
      trace(s.id, { kind: "approval_decision", name: p.waiting.function.name, approved: false, via: "superseded" });
      this.closeRound(s, p.calls, p.results, NOT_EXECUTED_SUPERSEDED);
    }
    this.pushUser(s, text);
    return this.loop(s, 0);
  }

  /** Resume after the guest approves or rejects the pending action. */
  async resume(s: Session, approved: boolean): Promise<AgentReply> {
    const p = s.pending;
    if (!p) return { type: "message", text: "There is nothing waiting for your approval." };
    s.pending = undefined;
    trace(s.id, { kind: "approval_decision", name: p.waiting.function.name, approved, via: "user" });

    // Real execution: the server re-validates the booking state.
    p.results[p.waiting.id] = approved ? (await this.callTool(s, p.waiting, "approved")).text : REJECTED;

    const step = await this.handleCalls(s, p.calls, p.results, p.steps);
    if (step.paused) return step.reply;
    return this.loop(s, p.steps);
  }

  private async loop(s: Session, steps: number): Promise<AgentReply> {
    for (;;) {
      let res: LlmResponse;
      try {
        res = await this.llm(s.id, systemPrompt(s), s.messages, this.tools);
      } catch {
        return this.reply(s, "Sorry, I'm having trouble reaching the assistant service right now. Please try again in a moment.");
      }
      const { message } = res;
      const calls = message.tool_calls ?? [];
      s.messages.push({
        role: "assistant",
        content: message.content ?? null,
        ...(calls.length > 0 && { tool_calls: calls }),
      });

      if (calls.length === 0) {
        if (message.refusal) return this.reply(s, "Sorry, I can't help with that. I can help with your booking, check-in or checkout.");
        return this.reply(s, message.content?.trim() || "Is there anything else I can help with on your booking?");
      }

      const fnCalls = calls as ToolCall[]; // non-function calls are answered with an error in handleCalls
      if (steps >= this.maxSteps) {
        // Never leave a dangling tool_call in history.
        for (const c of fnCalls) trace(s.id, { kind: "tool_skipped", name: c.function?.name, args: c.function?.arguments, reason: "step limit" });
        this.closeRound(s, fnCalls, {}, NOT_EXECUTED_LIMIT);
        trace(s.id, { kind: "step_limit", steps });
        return this.reply(
          s,
          `I stopped after ${steps} tool step${steps === 1 ? "" : "s"} without finishing (limit: ${this.maxSteps}). Please try rephrasing or asking one thing at a time.`,
        );
      }

      steps++;
      const step = await this.handleCalls(s, fnCalls, {}, steps);
      if (step.paused) return step.reply;
    }
  }

  /**
   * Handle calls in order (skipping ones that already have results); pause at the first
   * call needing approval. When all are handled, append the tool messages.
   */
  private async handleCalls(s: Session, calls: ToolCall[], results: Record<string, string>, steps: number): Promise<Step> {
    for (const c of calls) {
      if (c.id in results) continue;
      if (c.type !== "function" || !c.function) {
        results[c.id] = err("Unsupported tool call type.");
        continue;
      }
      if (parseArgs(c) === null) {
        results[c.id] = err(`Invalid JSON arguments for ${c.function.name}.`);
        continue;
      }
      if (!APPROVAL_REQUIRED.has(c.function.name)) {
        results[c.id] = (await this.callTool(s, c, "auto")).text;
        continue;
      }

      // Dry run first: invalid requests are refused without bothering the guest.
      const dry = await this.callTool(s, c, "dry_run");
      if (dry.isError) {
        results[c.id] = dry.text;
        continue;
      }

      const summary = approvalSummary(s, parseArgs(c));
      let proposal: unknown = null;
      try { proposal = JSON.parse(dry.text).proposal; } catch { /* keep null */ }
      s.pending = { calls, results, waiting: c, steps, summary };
      trace(s.id, { kind: "approval_requested", name: c.function.name, args: parseArgs(c), summary });
      const last = s.messages.at(-1);
      const text = last?.role === "assistant" && typeof last.content === "string" ? last.content.trim() : "";
      return { paused: true, reply: { type: "approval_required", text, summary, proposal } };
    }
    this.closeRound(s, calls, results, err("Not executed."));
    return { paused: false };
  }

  /** Append one tool message per call, in call order; calls without a result get `fallback`. */
  private closeRound(s: Session, calls: ToolCall[], results: Record<string, string>, fallback: string): void {
    for (const c of calls) {
      s.messages.push({ role: "tool", tool_call_id: c.id, content: results[c.id] ?? fallback });
    }
  }

  private async callTool(s: Session, c: ToolCall, mode: "auto" | "dry_run" | "approved") {
    const meta: ToolMeta = { guestId: s.guestId, room: s.room, ...(mode === "dry_run" && { dryRun: true }) };
    const args = parseArgs(c) ?? {};
    let r: { text: string; isError: boolean };
    try {
      r = await this.mcp.callTool(c.function.name, args, meta);
    } catch (e) {
      // Transport failure (e.g. server process died): never throw; return an {error} result.
      const message = e instanceof Error ? e.message : String(e);
      trace(s.id, { kind: "tool_error", name: c.function.name, args, meta, error: message, mode });
      return { text: JSON.stringify({ error: "The hostel system is unavailable right now. Please try again." }), isError: true };
    }
    // MCP isError results already carry {"error": "..."} JSON as content.
    trace(s.id, { kind: "tool_call", name: c.function.name, args, meta, result: r.text, isError: r.isError, mode });
    return r;
  }

  /** Append guest text; never create two consecutive user messages. */
  private pushUser(s: Session, text: string): void {
    const last = s.messages.at(-1);
    if (last?.role === "user" && typeof last.content === "string") last.content += `\n\n${text}`;
    else s.messages.push({ role: "user", content: text });
  }

  private reply(s: Session, text: string): AgentReply {
    trace(s.id, { kind: "assistant_reply", text });
    return { type: "message", text };
  }
}

function parseArgs(c: ToolCall): Record<string, unknown> | null {
  try {
    const v = JSON.parse(c.function.arguments || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Built in code from tool args + session, never from model text. */
function approvalSummary(s: Session, input: Record<string, unknown> | null): string {
  const { action, time } = (input ?? {}) as { action?: string; time?: string };
  const verb = action === "check_in" ? "Check in" : action === "check_out" ? "Check out" : `Run "${action}" for`;
  return `${verb} ${s.name}, room ${s.room}, at ${time ?? "now (current time)"}.`;
}
