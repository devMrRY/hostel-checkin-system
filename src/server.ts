/** Starts the web app: connects the MCP client, builds the agent, listens on PORT. */
import { Agent } from "./agent";
import { createApp } from "./app";
import { MAX_STEPS, MODEL, today } from "./config";
import { HostelMcpClient } from "./mcp-client";

const PORT = Number(process.env.PORT ?? 3000);

const mcp = new HostelMcpClient();
await mcp.connect();
const agent = new Agent(mcp);
await agent.init();
const app = createApp(agent);

const server = app.listen(PORT, () => {
  console.log(`Sunrise Hostel concierge on http://localhost:${PORT}  (model=${MODEL}, MAX_STEPS=${MAX_STEPS}, today=${today()})`);
});

async function shutdown(): Promise<void> {
  server.close();
  await mcp.close().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
