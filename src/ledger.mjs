import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { sipDir, sipLedgerFile } from "./paths.mjs";

export function recordSaving(entry) {
  try {
    fs.mkdirSync(sipDir, { recursive: true });
    fs.appendFileSync(sipLedgerFile, JSON.stringify(entry) + "\n");
  } catch {
    void 0;
  }
}

export async function readLedger() {
  const out = [];
  if (!fs.existsSync(sipLedgerFile)) return out;
  const stream = fs.createReadStream(sipLedgerFile, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      void 0;
    }
  }
  return out;
}

export function ledgerPath() {
  return sipLedgerFile;
}

export function ensureLedgerDir() {
  fs.mkdirSync(path.dirname(sipLedgerFile), { recursive: true });
}
