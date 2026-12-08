import { fileURLToPath } from "node:url";
import path from "node:path";
import dotenv from "dotenv";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Load .env before anything reads process.env. override: .env wins over the shell,
// so the app never inherits keys or proxy settings from the parent environment.
dotenv.config({ path: path.join(ROOT, ".env"), override: true, quiet: true });

export const DATA_FILE = path.join(ROOT, "data", "bookings.json");
export const SEED_FILE = path.join(ROOT, "data", "bookings.seed.json");
export const TRACE_DIR = path.join(ROOT, "traces");

export const MAX_STEPS = Number(process.env.MAX_STEPS ?? 5);
export const MODEL = process.env.MODEL ?? "gemini-3.5-flash-lite";

/** Tools listed here never run without explicit guest approval (enforced in agent.ts). */
export const APPROVAL_REQUIRED = new Set<string>(["request_stay_action"]);

/** Today's date (YYYY-MM-DD); TODAY env overrides for reproducible demos. */
export function today(): string {
  return process.env.TODAY ?? new Date().toISOString().slice(0, 10);
}
