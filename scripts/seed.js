// Loads the tally from the original Claude artifact (as of 26 Nov 2026).
// Safe to run more than once: existing mats are left alone.
import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = process.env.DB_PATH || path.join(root, "data", "fundraiser.db");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.exec(`CREATE TABLE IF NOT EXISTS mats (
  n INTEGER PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('pending','funded')),
  name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, confirmed_at INTEGER);`);

const funded = { 1: "Syed Hussain", 6: "Syed Hussain", 8: "Syed Hussain", 63: "" };
const ins = db.prepare(
  "INSERT OR IGNORE INTO mats (n, status, name, created_at, confirmed_at) VALUES (?, 'funded', ?, ?, ?)"
);
const now = Date.now();
let added = 0;
for (const [n, name] of Object.entries(funded)) added += ins.run(Number(n), name, now, now).changes;
console.log(`Seeded ${added} funded mats into ${DB_PATH}`);
