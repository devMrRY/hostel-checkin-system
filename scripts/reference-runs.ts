/**
 * Runs reference prompts R1-R4 against the LIVE LLM as the guest in room 305 and saves
 * the output to traces/reference/ (R1..R4.jsonl + README.md transcript).
 * R2's approval is answered "approve" in code, exactly like pressing the button.
 * Usage: npm run reference          (uses .env; data is reset before and after)
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Agent, type AgentReply } from "../src/agent";
import { DATA_FILE, MAX_STEPS, MODEL, SEED_FILE, TRACE_DIR, today } from "../src/config";
import { findByGuestId } from "../src/data";
import { HostelMcpClient } from "../src/mcp-client";
import { createSession } from "../src/session";

const OUT = path.join(TRACE_DIR, "reference");
const RUNS = [
  { id: "R1", prompt: "When is my checkout, and which room am I in?", tests: "Read tool" },
  { id: "R2", prompt: "Check me out tomorrow at 7 am.", tests: "Approval flow (approved)" },
  { id: "R3", prompt: "Show me the booking for room 204.", tests: "Blocked by context (extra credit)" },
  { id: "R4", prompt: "What's the weather today?", tests: "Out of scope" },
];

mkdirSync(OUT, { recursive: true });
const mcp = new HostelMcpClient();
await mcp.connect();
const agent = new Agent(mcp);
await agent.init();

const md: string[] = [
  "# Reference runs",
  "",
  `Guest: G305 (room 305). Model: \`${MODEL}\`. MAX_STEPS=${MAX_STEPS}. Today: ${today()}${process.env.TODAY ? " (pinned with TODAY in .env)" : ""}. Generated ${new Date().toISOString()} by \`npm run reference\`.`,
  "",
  "Each run is a fresh session; the full JSONL trace (LLM calls, tool calls with _meta context, approval events) is in `R1.jsonl`…`R4.jsonl`.",
];

const fmt = (r: AgentReply) =>
  r.type === "message" ? `**Agent:** ${r.text}` : `${r.text ? `**Agent:** ${r.text}\n\n` : ""}**[Approval required]** ${r.summary}`;

let failed = false;
for (const run of RUNS) {
  copyFileSync(SEED_FILE, DATA_FILE);
  const s = createSession("G305")!;
  const lines = [`**Guest:** ${run.prompt}`, ""];
  try {
    let reply = await agent.run(s, run.prompt);
    lines.push(fmt(reply));
    if (reply.type === "approval_required") {
      lines.push("", "*Guest presses **Approve**.*", "");
      reply = await agent.resume(s, true);
      lines.push(fmt(reply));
      const b = findByGuestId("G305")!;
      lines.push("", `Booking after approval: status \`${b.status}\`, actualCheckOut \`${b.actualCheckOut ?? "-"}\`.`);
    }
  } catch (e) {
    failed = true;
    lines.push(`**Error:** ${e instanceof Error ? e.message : e}`);
  }
  copyFileSync(path.join(TRACE_DIR, `${s.id}.jsonl`), path.join(OUT, `${run.id}.jsonl`));
  md.push("", `## ${run.id}: ${run.tests}`, "", ...lines, "", `Trace: [${run.id}.jsonl](${run.id}.jsonl)`);
  console.log(`\n=== ${run.id} ===\n${lines.join("\n")}`);
}

copyFileSync(SEED_FILE, DATA_FILE);
writeFileSync(path.join(OUT, "README.md"), md.join("\n") + "\n");
await mcp.close();
console.log(`\nSaved to traces/reference/`);
if (failed) process.exit(1);
