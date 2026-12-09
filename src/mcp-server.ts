/**
 * Sunrise Hostel MCP server (stdio).
 * Guest context (guestId, room) arrives in request _meta from the app session,
 * never from tool arguments the LLM controls.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { findByGuestId, loadBookings, saveBookings, type Booking } from "./data";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const fail = (error: string): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify({ error }) }],
  isError: true,
});

interface GuestContext {
  guestId: string;
  room: string;
  dryRun: boolean;
}

function readContext(meta: Record<string, unknown> | undefined): GuestContext | null {
  const guestId = meta?.guestId;
  const room = meta?.room;
  if (typeof guestId !== "string" || typeof room !== "string") return null;
  return { guestId, room, dryRun: meta?.dryRun === true };
}

const view = (b: Booking) => ({
  name: b.name,
  room: b.room,
  checkIn: b.checkIn,
  checkOut: b.checkOut,
  status: b.status,
  ...(b.actualCheckIn && { actualCheckIn: b.actualCheckIn }),
  ...(b.actualCheckOut && { actualCheckOut: b.actualCheckOut }),
});

/** Wrap handlers so nothing ever throws back to the client. */
function safe<A>(fn: (args: A, meta: Record<string, unknown> | undefined) => ToolResult) {
  return async (args: A, extra: { _meta?: Record<string, unknown> }): Promise<ToolResult> => {
    try {
      return fn(args, extra._meta);
    } catch (e) {
      return fail(`Internal error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

/** "Room 305", " room no. 305 " and "305" all compare equal; anything else stays different (fails closed). */
const normalizeRoom = (r: string) => r.trim().toLowerCase().replace(/^room\s*(no\.?|number|#)?\s*/, "");

const ISO_DATETIME = z.iso.datetime({ local: true, offset: true });

const server = new McpServer({ name: "sunrise-hostel", version: "1.0.0" });

// Read-only tool: no approval needed.
server.registerTool(
  "get_booking",
  {
    description:
      "Look up the logged-in guest's booking (room, dates, status). The guest is identified by the app automatically. " +
      "Only pass `room` if the guest explicitly names a room number; access is checked server-side.",
    inputSchema: { room: z.string().optional().describe("Room number the guest explicitly asked about, if any") },
    annotations: { readOnlyHint: true },
  },
  safe<{ room?: string }>(({ room }, meta) => {
    const ctx = readContext(meta);
    if (!ctx) return fail("No guest session. Please log in again.");
    if (room !== undefined && normalizeRoom(room) !== normalizeRoom(ctx.room)) {
      return fail("Access denied: you can only view the booking for your own room.");
    }
    const booking = findByGuestId(ctx.guestId);
    if (!booking) return fail("No booking found for your account.");
    return ok(view(booking));
  }),
);

// Action tool: requires human approval (enforced by the client via APPROVAL_REQUIRED).
server.registerTool(
  "request_stay_action",
  {
    description:
      "Check the logged-in guest in or out. The guest must approve before it takes effect. " +
      "Only call when the guest clearly asked for check-in or check-out.",
    inputSchema: {
      action: z.enum(["check_in", "check_out"]),
      time: z.string().optional()
        .describe("Requested ISO 8601 datetime, e.g. 2026-12-09T07:00:00. Omit for now."),
    },
    annotations: { destructiveHint: true },
  },
  safe<{ action: "check_in" | "check_out"; time?: string }>(({ action, time }, meta) => {
    const ctx = readContext(meta);
    if (!ctx) return fail("No guest session. Please log in again.");
    // Validated here (not in the zod schema) so a bad value yields {error}, not a protocol error.
    if (time !== undefined && !ISO_DATETIME.safeParse(time).success) {
      return fail(`Invalid time "${time}". Use an ISO 8601 datetime like 2026-12-09T07:00:00.`);
    }

    const bookings = loadBookings();
    const booking = bookings.find((b) => b.id === ctx.guestId);
    if (!booking) return fail("No booking found for your account.");

    if (action === "check_in" && booking.status !== "booked") {
      return fail(
        booking.status === "checked-in"
          ? "You are already checked in."
          : "This booking is already checked out and cannot be checked in again.",
      );
    }
    if (action === "check_out" && booking.status !== "checked-in") {
      return fail(
        booking.status === "booked"
          ? "You have not checked in yet, so you cannot check out."
          : "You are already checked out.",
      );
    }

    const when = time ?? new Date().toISOString();
    const newStatus = action === "check_in" ? "checked-in" : "checked-out";
    const proposal = { action, room: booking.room, from: booking.status, to: newStatus, time: when };

    if (ctx.dryRun) return ok({ valid: true, proposal });

    booking.status = newStatus;
    if (action === "check_in") booking.actualCheckIn = when;
    else booking.actualCheckOut = when;
    saveBookings(bookings);
    return ok({ done: true, ...proposal, booking: view(booking) });
  }),
);

await server.connect(new StdioServerTransport());
