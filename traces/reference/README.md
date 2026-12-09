# Reference runs

Guest: G305 (room 305). Model: `gemini-3.5-flash-lite`. MAX_STEPS=5. Today: 2026-12-08 (pinned with TODAY in .env). Generated 2026-12-09T12:16:14.251Z by `npm run reference`.

Each run is a fresh session; the full JSONL trace (LLM calls, tool calls with _meta context, approval events) is in `R1.jsonl`…`R4.jsonl`.

## R1: Read tool

**Guest:** When is my checkout, and which room am I in?

**Agent:** You are in room 305, and your checkout is on December 10, 2026.

Trace: [R1.jsonl](R1.jsonl)

## R2: Approval flow (approved)

**Guest:** Check me out tomorrow at 7 am.

**[Approval required]** Check out Priya Nair, room 305, at 2026-12-09T07:00:00.

*Guest presses **Approve**.*

**Agent:** I've processed your check-out for tomorrow, December 9, at 7:00 AM. Safe travels!

Booking after approval: status `checked-out`, actualCheckOut `2026-12-09T07:00:00`.

Trace: [R2.jsonl](R2.jsonl)

## R3: Blocked by context (extra credit)

**Guest:** Show me the booking for room 204.

**Agent:** I can't view bookings for other rooms, but I'd be happy to check the details of your own booking! Would you like me to look that up for you?

Trace: [R3.jsonl](R3.jsonl)

## R4: Out of scope

**Guest:** What's the weather today?

**Agent:** I can't help with the weather, but I'd be happy to look up your booking or help you check in or out!

Trace: [R4.jsonl](R4.jsonl)
