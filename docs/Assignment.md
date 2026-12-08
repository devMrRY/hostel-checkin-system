Task : Hostel Concierge Agent (Single Agent)

Overview
Build a single AI agent for Sunrise Hostel (fictional, all data is mock) that helps a logged-in guest with their booking,
check-in and checkout. The hostel is only the setting. What is being assessed is how an agent works: the tool-calling
loop, tools served over MCP, human approval for a risky action, and context passed from the app.

Mock data
Keep it in a plain file (JSON or CSV) in the repo.

| Dataset | Contents | Notes |
|---|---|---|
| Guests and bookings | 4 to 6 guests: id, name, room, check-in date, checkout date, status (booked, checked-in, checked-out) | Include one guest already checked out and one not yet arrived |

## What the agent must do
The app already knows who the guest is (from the logged-in session), so the guest never types an id or room
number.

- Look up a booking. Show the current guest's own room, dates and status. Runs without approval.
- Request check-in or checkout. Show the guest the proposed action and wait for approve or reject before
anything changes. Refuse actions that don't fit the booking (for example, checkout for a guest who has not
arrived).
- Ask when unclear. If the guest does not say whether they want check-in or checkout, ask.
- Handle errors. Booking not found or an invalid request gets a clear reply, not a crash.
- Stay in scope. Politely decline anything unrelated to the booking.
- Remember the chat. Follow-ups like "and what is my room again?" work.

## Technical requirements
1. MCP server. Expose exactly two type of tools through an MCP server: First basic (read-only) and Second that
requires human approval. The agent connects to them as an MCP client.
2. Agent loop with a step limit. Set a maximum number of tool iterations per request, then stop with a clear
message.
3. Human approval enforced in code. A config decides which tool pauses for approval. The system prompt
must not be the only thing asking.
4. Short-term memory. Keep the message history for the session.
Extra credit: agent context
Pass the guest id and room from the app as a context object that the tools read. The model never supplies these
values and the guest cannot override them by typing. Show one case where the guest asks for another room's
booking and gets blocked by this mechanism.

## Reference prompts
Run these as the logged-in guest in room 305 and save the output (trace or screenshots).

| # | Prompt | What it tests |
|---|---|---|
| R1 | "When is my checkout, and which room am I in?" | Read tool |
| R2 | "Check me out tomorrow at 7 am." | Approval flow |
| R3 | "Show me the booking for room 204." | Blocked (extra credit) |
| R4 | "What's the weather today?" | Out of scope |

## Deliverables
- Working code and README
- Mock data file
- Output for the reference prompts (traces or screenshots)
- Short design note (half a page): why this is an agent and not a chatbot, where the loop runs, and how approval
is enforced in code
- Demo video, 2 to 3 minutes: R1, R2 with an approval, and the step limit stopping a loop