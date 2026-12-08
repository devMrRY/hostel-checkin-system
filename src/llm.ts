/**
 * The only module that touches the LLM SDK. Uses the OpenAI SDK against any
 * OpenAI-compatible endpoint (Gemini by default; Groq or Ollama via .env).
 */
import OpenAI from "openai";
import { MODEL } from "./config";
import { trace } from "./trace";
import type { ToolDef } from "./mcp-client";

export type MessageParam = OpenAI.Chat.ChatCompletionMessageParam;
export type AssistantMessage = OpenAI.Chat.ChatCompletionMessage;
export type ToolCall = OpenAI.Chat.ChatCompletionMessageFunctionToolCall;
export type ToolMessage = OpenAI.Chat.ChatCompletionToolMessageParam;
export type FunctionTool = OpenAI.Chat.ChatCompletionFunctionTool;

export interface LlmResponse {
  message: AssistantMessage;
  finishReason: string | null;
}

// baseURL is explicit: never inherit provider URLs from the parent shell.
const client = new OpenAI({
  apiKey: process.env.LLM_API_KEY ?? "missing-key",
  baseURL: process.env.LLM_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai/",
});

export function toOpenAiTools(tools: ToolDef[]): FunctionTool[] {
  return tools.map((t) => {
    // Strip JSON-Schema keys some providers (e.g. Gemini) reject.
    const { $schema: _s, ...parameters } = t.inputSchema as Record<string, unknown>;
    return { type: "function", function: { name: t.name, description: t.description ?? "", parameters } };
  });
}

/** One LLM call. Throws a readable Error on failure; the caller turns it into a friendly reply. */
export async function chat(
  sessionId: string,
  system: string,
  messages: MessageParam[],
  tools: FunctionTool[],
): Promise<LlmResponse> {
  try {
    const res = await client.chat.completions.create({
      model: MODEL,
      messages: [{ role: "system", content: system }, ...messages],
      tools,
      tool_choice: "auto",
    });
    const choice = res.choices[0];
    if (!choice) throw new Error("empty response (no choices)");
    // Some compatible providers omit tool_call ids; the API contract needs them.
    choice.message.tool_calls?.forEach((c, i) => { if (!c.id) c.id = `call_${Date.now()}_${i}`; });
    trace(sessionId, {
      kind: "llm_call",
      model: res.model ?? MODEL,
      stop_reason: choice.finish_reason,
      usage: res.usage,
      content: choice.message,
    });
    return { message: choice.message, finishReason: choice.finish_reason };
  } catch (e) {
    const msg =
      e instanceof OpenAI.AuthenticationError ? "authentication failed (check LLM_API_KEY)"
      : e instanceof OpenAI.RateLimitError ? "rate limited"
      : e instanceof OpenAI.APIConnectionError ? `cannot reach ${client.baseURL}`
      : e instanceof OpenAI.APIError ? `API error ${e.status}: ${e.message}`
      : e instanceof Error ? e.message : String(e);
    trace(sessionId, { kind: "llm_error", error: msg });
    throw new Error(msg);
  }
}
