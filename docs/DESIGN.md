# Design note

**Why this is an agent, not a chatbot.** A chatbot maps a message to a reply. Here the model decides
*what to do*: it chooses whether to call a tool, which one, and with what arguments, reads the result, and
decides again, looping until it can answer. "Check me out tomorrow at 7 am" becomes a tool call with a
computed ISO time; an error from a tool (not arrived yet, wrong room) is fed back and turned into an
explanation; an unclear request ("I want to leave… or arrive?") leads the model to ask instead of acting.
The tools act on real state (`data/bookings.json`), and the agent keeps the session's full message history,
so follow-ups like "and what is my room again?" work.

**Where the loop runs.** In the client, `src/agent.ts`, inside the web server process. Each request:
send system prompt + history + tool list to the LLM; if it returns tool calls, execute them through the MCP
client (stdio to `src/mcp-server.ts`), append one `tool` message per call in order, and repeat. A step counter
stops the loop at `MAX_STEPS` (from `.env`) with a clear message, closing any open tool calls so the history
stays valid. The LLM never talks to the MCP server directly, and the guest's identity is never a tool
argument: `guestId` and `room` come from the server-side session (mock login, httpOnly cookie) and travel in
the MCP request `_meta`. The server checks them, so asking for room 204 as the room 305 guest is refused by
code (`Access denied`), even if the model is persuaded to ask.

**How approval is enforced in code.** `APPROVAL_REQUIRED` in `src/config.ts` lists the tools that need a
human (`request_stay_action`). When the model calls one, the loop does not execute it. It first makes a
*dry run* (validation only, nothing written) so impossible requests are refused without bothering the guest,
then stores the pending call in the session and returns `approval_required` with a summary built in code from
the arguments and session, not from model text. Only `POST /approve` with `approved: true` executes the
real call, and the MCP server re-validates the booking at that moment. Rejecting, or sending a new message
instead, records "not executed" for the call. The system prompt even tells the model *not* to ask for
confirmation itself: the gate is the code, not the prompt.
