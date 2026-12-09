import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { TRACE_DIR } from "./config";

export type TraceEvent =
  | { kind: "user_message"; text: string }
  | { kind: "server_error"; error: string }
  | { kind: "llm_call"; model: string; stop_reason: string | null; usage: unknown; content: unknown }
  | { kind: "llm_error"; error: string }
  | { kind: "tool_call"; name: string; args: unknown; meta: unknown; result: string; isError: boolean; mode: "auto" | "dry_run" | "approved" }
  | { kind: "tool_error"; name: string; args: unknown; meta: unknown; error: string; mode: string }
  | { kind: "tool_skipped"; name: string | undefined; args: unknown; reason: string }
  | { kind: "approval_requested"; name: string; args: unknown; summary: string }
  | { kind: "approval_decision"; name: string; approved: boolean; via: "user" | "superseded" }
  | { kind: "step_limit"; steps: number }
  | { kind: "assistant_reply"; text: string };

export function trace(sessionId: string, event: TraceEvent): void {
  mkdirSync(TRACE_DIR, { recursive: true });
  const line = JSON.stringify({ ts: new Date().toISOString(), sessionId, ...event });
  appendFileSync(path.join(TRACE_DIR, `${sessionId}.jsonl`), line + "\n");
}
