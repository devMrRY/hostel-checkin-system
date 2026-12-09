/** Offline test of the agent loop with a scripted fake LLM (no API key, no cost). */
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { Agent } from "../src/agent";
import { DATA_FILE, SEED_FILE } from "../src/config";
import { findByGuestId } from "../src/data";
import type { LlmResponse, MessageParam } from "../src/llm";
import { HostelMcpClient } from "../src/mcp-client";
import { createSession } from "../src/session";

let n = 0;
const call = (name: string, args: object | string) => ({
  id: `call_${++n}`,
  type: "function" as const,
  function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
});
const resp = (content: string | null, calls: ReturnType<typeof call>[] = []): LlmResponse => ({
  message: { role: "assistant", content, refusal: null, ...(calls.length && { tool_calls: calls }) },
  finishReason: calls.length ? "tool_calls" : "stop",
});

/** Every assistant tool_call is answered by tool messages, in order, immediately after; no consecutive user messages. */
function assertWellFormed(msgs: MessageParam[]) {
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === "user" && i > 0) assert.notEqual(msgs[i - 1].role, "user", `consecutive user at ${i}`);
    if (m.role !== "assistant" || !m.tool_calls?.length) continue;
    const ids = m.tool_calls.map((c) => c.id);
    const next = msgs.slice(i + 1, i + 1 + ids.length);
    assert.deepEqual(next.map((t) => (t.role === "tool" ? t.tool_call_id : `<${t.role}>`)), ids, `tool messages after ${i}`);
  }
}
const toolMsgs = (msgs: MessageParam[]) => msgs.filter((m) => m.role === "tool").map((m) => String(m.content));

const mcp = new HostelMcpClient();
await mcp.connect();
const results: string[] = [];
async function test(name: string, fn: () => Promise<void>) {
  copyFileSync(SEED_FILE, DATA_FILE);
  try { await fn(); results.push(`PASS ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${e instanceof Error ? e.message : e}`); }
}
function scripted(...responses: (LlmResponse | Error)[]) {
  return async () => {
    const r = responses.shift();
    if (!r) throw new Error("script exhausted");
    if (r instanceof Error) throw r;
    return r;
  };
}
async function agent(...responses: (LlmResponse | Error)[]) {
  const a = new Agent(mcp, scripted(...responses), 5); // fixed: independent of MAX_STEPS in .env
  await a.init();
  return a;
}

await test("R1 read tool, no approval", async () => {
  const s = createSession("G305")!;
  const a = await agent(resp(null, [call("get_booking", {})]), resp("Room 305, checkout 2026-12-10."));
  const r = await a.run(s, "When is my checkout?");
  assert.equal(r.type, "message");
  assert.equal(s.pending, undefined);
  assert.match(toolMsgs(s.messages)[0], /"room":"305"/);
  assertWellFormed(s.messages);
});

await test("R2 approval: parallel calls held, approve executes, results in call order", async () => {
  const s = createSession("G305")!;
  const a = await agent(
    resp("Sure.", [call("get_booking", {}), call("request_stay_action", { action: "check_out", time: "2026-12-09T07:00:00" }), call("get_booking", {})]),
    resp("You're checked out."),
  );
  const r = await a.run(s, "Check me out tomorrow at 7 am.");
  assert.equal(r.type, "approval_required");
  assert.match((r as any).summary, /Check out Priya Nair, room 305, at 2026-12-09T07:00:00/);
  assert.equal(Object.keys(s.pending!.results).length, 1, "first read held");
  assert.equal(s.messages.at(-1)!.role, "assistant", "no tool messages appended while paused");
  assert.equal(findByGuestId("G305")!.status, "checked-in", "must not change before approval");
  const r2 = await a.resume(s, true);
  assert.equal(r2.type, "message");
  assert.equal(findByGuestId("G305")!.status, "checked-out");
  const t = toolMsgs(s.messages);
  assert.match(t[0], /checked-in/);
  assert.match(t[1], /"done":true/);
  assert.match(t[2], /checked-out/, "later read runs after approval");
  assertWellFormed(s.messages);
});

await test("R2 reject leaves booking unchanged", async () => {
  const s = createSession("G305")!;
  const a = await agent(resp(null, [call("request_stay_action", { action: "check_out" })]), resp("OK, not changed."));
  await a.run(s, "Check me out");
  await a.resume(s, false);
  assert.equal(findByGuestId("G305")!.status, "checked-in");
  assert.match(toolMsgs(s.messages)[0], /rejected/);
  assertWellFormed(s.messages);
});

await test("invalid action refused without approval", async () => {
  const s = createSession("G402")!;
  const a = await agent(resp(null, [call("request_stay_action", { action: "check_out" })]), resp("You haven't checked in yet."));
  const r = await a.run(s, "Check me out");
  assert.equal(r.type, "message");
  assert.equal(s.pending, undefined);
  assert.match(toolMsgs(s.messages)[0], /"error":"You have not checked in yet/);
  assertWellFormed(s.messages);
});

await test("R3 other room blocked by context", async () => {
  const s = createSession("G305")!;
  const a = await agent(resp(null, [call("get_booking", { room: "204" })]), resp("Sorry, I can only show your own booking."));
  await a.run(s, "Show me the booking for room 204.");
  assert.match(toolMsgs(s.messages)[0], /Access denied/);
  assertWellFormed(s.messages);
});

await test("malformed tool arguments -> {error}, no crash", async () => {
  const s = createSession("G305")!;
  const a = await agent(resp(null, [call("get_booking", "{not json")]), resp("Let me try again."));
  const r = await a.run(s, "hi");
  assert.equal(r.type, "message");
  assert.match(toolMsgs(s.messages)[0], /Invalid JSON arguments/);
  assertWellFormed(s.messages);
});

await test("new message while pending = rejection; all calls closed", async () => {
  const s = createSession("G305")!;
  const a = await agent(
    resp(null, [call("request_stay_action", { action: "check_out" }), call("get_booking", {})]),
    resp("Cancelled. Your room is 305."),
  );
  await a.run(s, "Check me out");
  await a.run(s, "Actually, what is my room again?");
  const t = toolMsgs(s.messages);
  assert.equal(t.length, 2);
  assert.ok(t.every((c) => /Not executed/.test(c)));
  assert.equal(s.messages[4].role, "user");
  assert.equal(findByGuestId("G305")!.status, "checked-in");
  assertWellFormed(s.messages);
});

await test("step limit stops loop (MAX_STEPS=1)", async () => {
  const s = createSession("G305")!;
  const loopy = Array.from({ length: 3 }, () => resp(null, [call("get_booking", {})]));
  const a = new Agent(mcp, scripted(...loopy), 1);
  await a.init();
  const r = await a.run(s, "loop forever");
  assert.match((r as any).text, /stopped after 1 tool step without finishing \(limit: 1\)/);
  assert.equal(s.messages.at(-1)!.role, "tool");
  assert.match(String(s.messages.at(-1)!.content), /step limit/);
  assertWellFormed(s.messages);
  const a2 = await agent(resp("Hi again"));
  await a2.run(s, "hello");
  assertWellFormed(s.messages);
});

await test("MAX_STEPS=1: lookup runs, then checkout is stopped before approval", async () => {
  const s = createSession("G305")!;
  const a = new Agent(mcp, scripted(
    resp(null, [call("get_booking", {})]),
    resp(null, [call("request_stay_action", { action: "check_out", time: "2026-12-09T07:00:00" })]),
  ), 1);
  await a.init();
  const r = await a.run(s, "Look up my booking and check me out tomorrow, if i am checked in and my checkout date is in range");
  assert.equal(r.type, "message", "no approval card");
  assert.match((r as any).text, /limit: 1/);
  assert.equal(s.pending, undefined);
  const tools = toolMsgs(s.messages);
  assert.match(tools[0], /"status":"checked-in"/);
  assert.match(tools[1], /step limit/);
  assert.equal(findByGuestId("G305")!.status, "checked-in", "booking unchanged");
  assertWellFormed(s.messages);
});

await test("LLM failure -> friendly reply; next message merges, no consecutive user", async () => {
  const s = createSession("G305")!;
  const a = await agent(new Error("boom"), resp("Hello!"));
  const r = await a.run(s, "hi");
  assert.match((r as any).text, /trouble reaching/);
  await a.run(s, "hi again");
  assert.equal(s.messages.filter((m) => m.role === "user").length, 1);
  assertWellFormed(s.messages);
});

await test("short-term memory: earlier turns are sent to the LLM", async () => {
  const s = createSession("G305")!;
  const seen: MessageParam[][] = [];
  const replies = [resp("Hello!"), resp("Your last message was: hi")];
  const a = new Agent(mcp, async (_id, _sys, msgs) => { seen.push(structuredClone(msgs)); return replies.shift()!; });
  await a.init();
  await a.run(s, "hi");
  await a.run(s, "what was my last message?");
  assert.deepEqual(seen[1].map((m) => [m.role, m.content]), [
    ["user", "hi"], ["assistant", "Hello!"], ["user", "what was my last message?"],
  ]);
});

copyFileSync(SEED_FILE, DATA_FILE);
await mcp.close();
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) process.exit(1);
