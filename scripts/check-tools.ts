/** Milestone 1 smoke test: exercises both MCP tools with good and bad context. */
import { HostelMcpClient, type ToolMeta } from "../src/mcp-client";

const G305: ToolMeta = { guestId: "G305", room: "305" };
const G402: ToolMeta = { guestId: "G402", room: "402" }; // booked, not arrived
const GHOST: ToolMeta = { guestId: "G999", room: "999" };

const mcp = new HostelMcpClient();
await mcp.connect();

const cases: [string, string, Record<string, unknown>, ToolMeta | undefined][] = [
  ["R1 own booking", "get_booking", {}, G305],
  ["R3 other room blocked", "get_booking", { room: "204" }, G305],
  ["own room explicitly", "get_booking", { room: "305" }, G305],
  ["own room as 'Room 305'", "get_booking", { room: "Room 305" }, G305],
  ["other room as 'Room 204'", "get_booking", { room: "Room 204" }, G305],
  ["booking not found", "get_booking", {}, GHOST],
  ["no session meta", "get_booking", {}, undefined],
  ["checkout dry-run", "request_stay_action", { action: "check_out", time: "2026-12-09T07:00:00" }, { ...G305, dryRun: true }],
  ["checkout before arrival", "request_stay_action", { action: "check_out" }, G402],
  ["check-in when already in", "request_stay_action", { action: "check_in" }, G305],
  ["bad time format", "request_stay_action", { action: "check_out", time: "tomorrow 7am" }, G305],
  ["checkout real", "request_stay_action", { action: "check_out", time: "2026-12-09T07:00:00" }, G305],
  ["checkout again", "request_stay_action", { action: "check_out" }, G305],
];

for (const [label, tool, args, meta] of cases) {
  const r = await mcp.callTool(tool, args, meta as ToolMeta);
  console.log(`${r.isError ? "ERR" : "OK "} ${label.padEnd(26)} ${r.text}`);
}

const tools = await mcp.listTools();
console.log("\nTool schemas the LLM sees:");
for (const t of tools) console.log(` - ${t.name}: ${JSON.stringify(t.inputSchema.properties)}`);

await mcp.close();
