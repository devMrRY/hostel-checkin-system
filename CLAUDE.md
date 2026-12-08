# Sunrise Hostel Concierge Agent (NAGP assignment)

Requirements: see docs/ASSIGNMENT.md. Follow them exactly.

## Stack
- TypeScript, Node 20+, run with tsx. Express for the web API + a static chat page.
- @modelcontextprotocol/sdk (stdio) for the MCP server and client, zod for schemas.
- LLM: any OpenAI-compatible endpoint via the `openai` npm SDK (default: Google Gemini;
  Groq and Ollama work by changing .env only: LLM_API_KEY, LLM_BASE_URL, MODEL).
  Keep provider code in src/llm.ts only. No paid Anthropic API.

## Architecture rules
- Agent loop runs in the client (src/agent.ts), MAX_STEPS from config/env.
- Approval is enforced in code: APPROVAL_REQUIRED set in src/config.ts.
  The loop pauses, stores the pending tool call, and resumes via POST /approve.
- Guest context (guestId, room) comes from the session and is passed to tools
  via MCP request _meta. Never put it in a tool schema the LLM sees.
- Tools return {error: "..."} for invalid requests; never throw to the user.
- Mock data in data/bookings.json; the guest in room 305 is checked-in.

## Conventions
- Small files, no frameworks beyond the above. Run `npx tsc --noEmit` after changes.
- Log every LLM call and tool call to traces/ as JSONL.
- Message history uses the OpenAI chat format: every assistant tool_call must be followed
  by exactly one {role:"tool", tool_call_id} message (in call order) before anything else.
- Offline loop tests: `npm run test:loop` (scripted fake LLM, no key needed).