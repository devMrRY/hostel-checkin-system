# Sunrise Hostel Concierge Agent

A single AI agent that helps a logged-in guest of Sunrise Hostel (fictional, all data mock) look up their
booking and check in or out. It demonstrates a client-side tool-calling loop with a step limit,
tools served over MCP, human approval enforced in code, short-term memory, and guest context passed
from the app (extra credit).

- Requirements: [docs/Assignment.md](docs/Assignment.md)
- Design note: [docs/DESIGN.md](docs/DESIGN.md)
- Reference runs R1-R4 (live model): [traces/reference/](traces/reference/README.md)

## Setup

Requires Node 20+.

```bash
npm install
cp .env.example .env     # then fill in LLM_API_KEY
```

`.env` settings:

| Variable | Meaning | Default |
|---|---|---|
| `LLM_API_KEY` | API key for any OpenAI-compatible endpoint | (required) |
| `LLM_BASE_URL` | Endpoint URL | Google Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`) |
| `MODEL` | Model name | `gemini-3.5-flash-lite` |
| `MAX_STEPS` | Max tool steps per request | `5` |
| `TODAY` | Fixed "today" (YYYY-MM-DD) for repeatable demos | real local date |
| `PORT` | Web server port | `3000` |

Groq or Ollama work by changing only `LLM_API_KEY`, `LLM_BASE_URL` and `MODEL`.

## Run

```bash
npm start              # web UI on http://localhost:3000
npm run cli            # terminal chat as guest G305 (--guest G402 for another guest)
npm run reset-data     # restore data/bookings.json from the seed
```

Log in on the page by choosing a guest (mock login; **Priya Nair, G305, room 305** is the reference guest).
The session lives in an httpOnly cookie, so a refresh keeps you logged in; use **Log out** in the navbar.

Mock data: [data/bookings.json](data/bookings.json) (seed: `bookings.seed.json`). Five guests: one checked out
(101), one not yet arrived (402), and the room 305 guest checked in.

## Tests (no API key needed)

```bash
npx tsc --noEmit
npm run check:tools    # calls both MCP tools directly with good/bad context
npm run test:loop      # agent loop with a scripted fake LLM: approval, reject, step limit, memory, errors
npm run test:context   # real HTTP app as G305: R3 room 204 blocked by code, spoofing ignored
npm run reset-data     # check:tools changes the data; reset afterwards
```

## Traces

Every LLM call, tool call (with the `_meta` context sent), approval request/decision and reply is appended to
`traces/<sessionId>.jsonl`. Newest trace:

```powershell
Get-ChildItem traces\*.jsonl | Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content
```

`npm run reference` re-runs R1-R4 against the live model and saves them to `traces/reference/`
(the only part of `traces/` that is committed).

## Project layout

| File | Role |
|---|---|
| `src/mcp-server.ts` | MCP server (stdio): `get_booking` (read-only), `request_stay_action` (needs approval) |
| `src/mcp-client.ts` | MCP client; passes guest context in request `_meta` |
| `src/agent.ts` | Agent loop: step limit, approval pause/resume, history |
| `src/config.ts` | `MAX_STEPS`, `APPROVAL_REQUIRED`, `TODAY` |
| `src/llm.ts` | The only file that talks to the LLM (OpenAI SDK) |
| `src/session.ts` | Session: guest, room, message history, pending approval |
| `src/app.ts`, `src/server.ts` | Express API (`/login`, `/me`, `/chat`, `/approve`, `/logout`) and startup |
| `public/` | Chat page |
| `src/trace.ts` | JSONL tracing |

## Demo (2-3 minutes)

1. `npm run reset-data`, `npm start`, open http://localhost:3000, log in as Priya Nair (G305).
2. **R1**: "When is my checkout, and which room am I in?" -> answered via `get_booking`, no approval.
3. **R2**: "Check me out tomorrow at 7 am." -> an approval card appears with a summary built in code.
   Nothing has changed yet (`data/bookings.json` still says `checked-in`). Press **Approve** -> checked out.
4. **Step limit**: stop the server, set `MAX_STEPS=1` in `.env` (it must be `.env`: it overrides the shell),
   `npm run reset-data`, `npm start`, log in as G305 and ask:
   "Look up my booking and check me out tomorrow, if i am checked in and my checkout date is in range".
   The model runs `get_booking` (step 1), then asks for `request_stay_action`; the loop stops before the
   approval card and replies "I stopped after 1 tool step without finishing (limit: 1)...". The booking is
   unchanged; the trace shows `tool_skipped` (reason "step limit") and `step_limit`. Restore `MAX_STEPS`
   afterwards. (Two steps depend on the model; `npm run test:loop` covers it deterministically with
   `MAX_STEPS=1`.)
5. Optional: **R3** "Show me the booking for room 204." -> `Access denied` from the tool (see the trace),
   **R4** "What's the weather today?" -> politely declined.
