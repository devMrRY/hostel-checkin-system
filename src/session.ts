import { randomUUID } from "node:crypto";
import { findByGuestId } from "./data";
import type { MessageParam, ToolCall } from "./llm";

/**
 * A paused tool round. `calls` are all tool_calls of the assistant message;
 * `results` holds tool-message content for calls already handled (by id).
 */
export interface Pending {
  calls: ToolCall[];
  results: Record<string, string>;
  waiting: ToolCall;  // the call awaiting approval
  steps: number;      // loop step count when paused
  summary: string;
}

export interface Session {
  id: string;
  guestId: string;
  room: string;
  name: string;
  messages: MessageParam[];
  pending?: Pending;
  /** What the guest saw in the chat UI (for restoring the page after a refresh). */
  transcript: { from: "user" | "agent" | "system"; text: string }[];
}

const sessions = new Map<string, Session>();

/** Mock login: the app (not the LLM, not the guest's text) decides guestId and room. */
export function createSession(guestId: string): Session | null {
  const booking = findByGuestId(guestId);
  if (!booking) return null;
  const s: Session = { id: randomUUID(), guestId, room: booking.room, name: booking.name, messages: [], transcript: [] };
  sessions.set(s.id, s);
  return s;
}

export function getSession(id: string): Session | undefined {
  return sessions.get(id);
}

export function deleteSession(id: string): void {
  sessions.delete(id);
}
