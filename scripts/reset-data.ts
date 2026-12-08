import { copyFileSync } from "node:fs";
import { DATA_FILE, SEED_FILE } from "../src/config";

copyFileSync(SEED_FILE, DATA_FILE);
console.log("bookings.json reset from seed.");
