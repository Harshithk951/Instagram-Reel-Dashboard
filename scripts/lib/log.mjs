import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "../..");
const OUTPUT_DIR = process.env.PIPELINE_OUTPUT_DIR || path.join(PROJECT_ROOT, "pipeline-output");

function logPath(dateDir) {
  return path.join(OUTPUT_DIR, dateDir, "log.jsonl");
}

export function appendRow(dateDir, row) {
  const lp = logPath(dateDir);
  fs.mkdirSync(path.dirname(lp), { recursive: true });
  fs.appendFileSync(lp, JSON.stringify(row) + "\n", "utf-8");
}

export function readAllRows() {
  const rows = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "log.jsonl") {
        const lines = fs.readFileSync(full, "utf-8").split("\n").filter(Boolean);
        for (const line of lines) {
          try { rows.push(JSON.parse(line)); }
          catch { console.warn(`log.mjs: skipping malformed line in ${full}`); }
        }
      }
    }
  };
  walk(OUTPUT_DIR);
  return rows;
}

export function findRow(date, id) {
  const lp = logPath(date);
  if (!fs.existsSync(lp)) return undefined;
  const lines = fs.readFileSync(lp, "utf-8").split("\n").filter(Boolean);
  let found;
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      if (row.id === id) found = row;
    } catch { console.warn(`log.mjs: skipping malformed line in ${lp}`); }
  }
  return found;
}
