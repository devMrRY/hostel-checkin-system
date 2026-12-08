import { readFileSync, writeFileSync } from "node:fs";
import { DATA_FILE } from "./config";

export type Status = "booked" | "checked-in" | "checked-out";

export interface Booking {
  id: string;
  name: string;
  room: string;
  checkIn: string;
  checkOut: string;
  status: Status;
  actualCheckIn?: string;
  actualCheckOut?: string;
}

export function loadBookings(): Booking[] {
  return JSON.parse(readFileSync(DATA_FILE, "utf8")) as Booking[];
}

export function saveBookings(bookings: Booking[]): void {
  writeFileSync(DATA_FILE, JSON.stringify(bookings, null, 2) + "\n");
}

export function findByGuestId(guestId: string): Booking | undefined {
  return loadBookings().find((b) => b.id === guestId);
}
