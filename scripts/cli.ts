/** Terminal chat for testing the agent before the web UI. Usage: npx tsx scripts/cli.ts --guest G305 */
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Agent, type AgentReply } from "../src/agent";
import { MAX_STEPS, MODEL, today } from "../src/config";
import { HostelMcpClient } from "../src/mcp-client";
import { createSession } from "../src/session";

const guestId = process.argv[process.argv.indexOf("--guest") + 1] ?? "G305";
const session = createSession(guestId);
if (!session) {
  console.error(`Unknown guest ${guestId}`);
  process.exit(1);
}

const mcp = new HostelMcpClient();
await mcp.connect();
const agent = new Agent(mcp);
await agent.init();

const rl = readline.createInterface({ input: stdin, output: stdout });
// Piped (non-TTY) input: read every line up front so none are lost; echo them for readable logs.
const piped: string[] | null = stdin.isTTY ? null : [];
if (piped) for await (const line of rl) piped.push(line);
/** Returns null when input ends instead of crashing. */
async function ask(q: string): Promise<string | null> {
  if (piped) {
    const line = piped.shift();
    if (line === undefined) return null;
    console.log(q + line);
    return line.trim();
  }
  try { return (await rl.question(q)).trim(); } catch { return null; }
}
console.log(`Logged in as ${session.name} (room ${session.room}). model=${MODEL} MAX_STEPS=${MAX_STEPS} today=${today()}`);
console.log(`Trace: traces/${session.id}.jsonl   (type "exit" to quit)\n`);

async function show(reply: AgentReply): Promise<void> {
  if (reply.type === "message") {
    console.log(`Agent: ${reply.text}\n`);
    return;
  }
  if (reply.text) console.log(`Agent: ${reply.text}`);
  console.log(`\n  [APPROVAL REQUIRED] ${reply.summary}`);
  const ans = await ask("  Approve? (y/n, or type a new message): ");
  if (ans === null) return;
  if (/^y(es)?$/i.test(ans)) return show(await agent.resume(session!, true));
  if (/^n(o)?$/i.test(ans)) return show(await agent.resume(session!, false));
  console.log();
  return show(await agent.run(session!, ans));
}

for (;;) {
  const text = await ask("You: ");
  if (text === null || text === "exit") break;
  if (!text) continue;
  await show(await agent.run(session, text));
}
rl.close();
await mcp.close();
