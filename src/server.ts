/**
 * Web API + static chat page.
 * Guest identity comes ONLY from the server-side session (mock login -> httpOnly cookie).
 * /chat and /approve never read guestId or room from the request body.
 */
import express, { type Request, type Response } from "express";
import path from "node:path";
import { Agent, type AgentReply } from "./agent";
import { MAX_STEPS, MODEL, ROOT, today } from "./config";
import { loadBookings } from "./data";
import { HostelMcpClient } from "./mcp-client";
import { createSession, deleteSession, getSession, type Session } from "./session";
import { trace } from "./trace";

const PORT = Number(process.env.PORT ?? 3000);
const COOKIE = "sid";

const mcp = new HostelMcpClient();
await mcp.connect();
const agent = new Agent(mcp);
await agent.init();

const app = express();
app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(ROOT, "public")));

function readSid(req: Request): string | undefined {
  const raw = req.headers.cookie ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function requireSession(req: Request, res: Response): Session | null {
  const sid = readSid(req);
  const s = sid ? getSession(sid) : undefined;
  if (!s) {
    res.status(401).json({ error: "Not logged in." });
    return null;
  }
  return s;
}

/** One request at a time per session, so history and pending approval never race. */
const locks = new Map<string, Promise<unknown>>();
function serialized<T>(s: Session, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(s.id) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(s.id, next);
  return next;
}

/** Runs `work` under the session lock; transcript updates happen inside the lock so they match history order. */
async function respond(res: Response, s: Session, work: () => Promise<AgentReply>): Promise<void> {
  const reply = await serialized(s, async (): Promise<AgentReply> => {
    let r: AgentReply;
    try {
      r = await work();
    } catch (e) {
      trace(s.id, { kind: "server_error", error: e instanceof Error ? e.message : String(e) });
      r = { type: "message", text: "Sorry, something went wrong. Please try again." };
    }
    if (r.text) s.transcript.push({ from: "agent", text: r.text });
    return r;
  });
  res.json(reply);
}

/** Mock login: lists guests to pick from (demo only). */
app.get("/api/guests", (_req, res) => {
  res.json(loadBookings().map((b) => ({ id: b.id, name: b.name })));
});

/** Mock login. The server looks up the room; the client only says which demo guest to log in as. */
app.post("/login", (req, res) => {
  const guestId = typeof req.body?.guestId === "string" ? req.body.guestId : "";
  const s = createSession(guestId);
  if (!s) {
    res.status(404).json({ error: "Unknown guest." });
    return;
  }
  // Logging in replaces any previous session in this browser.
  const old = readSid(req);
  if (old) deleteSession(old);
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(s.id)}; HttpOnly; SameSite=Strict; Path=/`);
  res.json(profile(s));
});

function profile(s: Session) {
  return {
    name: s.name,
    room: s.room,
    model: MODEL,
    maxSteps: MAX_STEPS,
    today: today(),
    transcript: s.transcript,
    pending: s.pending?.summary ?? null,
  };
}

/** Used by the page on load so a refresh keeps the guest logged in with their chat. */
app.get("/me", (req, res) => {
  const s = requireSession(req, res);
  if (s) res.json(profile(s));
});

app.post("/logout", (req, res) => {
  const sid = readSid(req);
  if (sid) {
    deleteSession(sid);
    locks.delete(sid);
  }
  res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

/** Only `message` is read from the body; any guestId/room fields are ignored. */
app.post("/chat", async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    res.status(400).json({ error: "Message is required." });
    return;
  }
  if (message.length > 2000) {
    res.status(400).json({ error: "Message is too long." });
    return;
  }
  await respond(res, s, () => {
    if (s.pending) s.transcript.push({ from: "system", text: "(New message sent instead of approving: the pending action is cancelled.)" });
    s.transcript.push({ from: "user", text: message });
    return agent.run(s, message);
  });
});

app.post("/approve", async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const approved = req.body?.approved;
  if (typeof approved !== "boolean") {
    res.status(400).json({ error: "`approved` must be true or false." });
    return;
  }
  await respond(res, s, () => {
    if (s.pending) s.transcript.push({ from: "system", text: approved ? "You approved the action." : "You rejected the action." });
    return agent.resume(s, approved);
  });
});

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
