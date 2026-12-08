import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { ROOT } from "./config";

export interface ToolMeta {
  guestId: string;
  room: string;
  dryRun?: boolean;
}

export interface ToolDef {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCallOutcome {
  isError: boolean;
  text: string;
}

export class HostelMcpClient {
  private client = new Client({ name: "sunrise-concierge", version: "1.0.0" });

  async connect(): Promise<void> {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", path.join(ROOT, "src", "mcp-server.ts")],
      cwd: ROOT,
      stderr: "inherit",
    });
    await this.client.connect(transport);
  }

  async listTools(): Promise<ToolDef[]> {
    const { tools } = await this.client.listTools();
    return tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  }

  /** Guest context goes in _meta, never in arguments. Never throws. */
  async callTool(name: string, args: Record<string, unknown>, meta: ToolMeta): Promise<ToolCallOutcome> {
    try {
      const res = await this.client.callTool({ name, arguments: args, _meta: { ...meta } });
      const content = Array.isArray(res.content) ? res.content : [];
      const text = content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
      return { isError: res.isError === true, text };
    } catch (e) {
      return { isError: true, text: JSON.stringify({ error: `Tool call failed: ${e instanceof Error ? e.message : e}` }) };
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
