import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { claudeProjectsDir } from "./paths.mjs";

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".jsonl")) out.push(full);
  }
}

export function listSessionFiles(dir = claudeProjectsDir) {
  const out = [];
  walk(dir, out);
  return out;
}

function decodeFolder(folder) {
  const m = folder.match(/(?:Downloads|Desktop|Documents|repos|projects|src|code|dev|git)-(.+)$/i);
  if (m) return m[1];
  const segs = folder.split("-").filter(Boolean);
  return segs.length ? segs[segs.length - 1] : folder;
}

function projectName(entry, file) {
  const cwd = entry.cwd || entry.workspace?.current_dir;
  if (cwd) return path.basename(cwd);
  const rel = path.relative(claudeProjectsDir, file);
  const folder = rel.split(/[\\/]/)[0] || path.basename(path.dirname(file));
  return decodeFolder(folder);
}

async function readLines(file, onLine) {
  const stream = fs.createReadStream(file, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    onLine(obj);
  }
}

export async function collectFile(file) {
  const session = path.basename(file).replace(/\.jsonl$/i, "");
  const records = [];
  await readLines(file, (entry) => {
    const message = entry.message;
    if (!message || !message.usage) return;
    const role = message.role || entry.type;
    if (role !== "assistant") return;
    const id = message.id || entry.uuid || `${file}:${entry.timestamp || ""}`;
    const usage = message.usage;
    records.push({
      id,
      session,
      file,
      model: message.model || "unknown",
      project: projectName(entry, file),
      cwd: entry.cwd || entry.workspace?.current_dir || null,
      timestamp: entry.timestamp || message.timestamp || null,
      usage: {
        input_tokens: usage.input_tokens || 0,
        output_tokens: usage.output_tokens || 0,
        cache_creation_input_tokens: usage.cache_creation_input_tokens || 0,
        cache_read_input_tokens: usage.cache_read_input_tokens || 0
      }
    });
  });
  return records;
}

export function dedupeById(records) {
  const seen = new Map();
  for (const record of records) {
    const prev = seen.get(record.id);
    if (!prev || total(record.usage) > total(prev.usage)) seen.set(record.id, record);
  }
  return [...seen.values()];
}

export async function collectMessages({ dir = claudeProjectsDir } = {}) {
  const files = listSessionFiles(dir);
  const all = [];
  for (const file of files) all.push(...(await collectFile(file)));
  return dedupeById(all);
}

export function total(usage) {
  return (
    (usage.input_tokens || 0) +
    (usage.output_tokens || 0) +
    (usage.cache_creation_input_tokens || 0) +
    (usage.cache_read_input_tokens || 0)
  );
}

export function dayOf(timestamp) {
  if (!timestamp) return "unknown";
  return String(timestamp).slice(0, 10);
}
