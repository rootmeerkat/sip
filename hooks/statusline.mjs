#!/usr/bin/env node
import path from "node:path";
import { loadConfig } from "../src/config.mjs";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

async function main() {
  const raw = await readStdin();
  let s;
  try {
    s = JSON.parse(raw);
  } catch {
    process.stdout.write("sip");
    return;
  }

  const parts = ["sip"];

  const model = s.model && s.model.display_name;
  if (model) parts.push(model);

  const ctx = s.context_window && s.context_window.used_percentage;
  if (typeof ctx === "number") parts.push("ctx " + Math.round(ctx) + "%");

  const cu = s.context_window && s.context_window.current_usage;
  if (cu) {
    const reads = cu.cache_read_input_tokens || 0;
    const cacheable = reads + (cu.cache_creation_input_tokens || 0);
    if (cacheable > 0) parts.push("cache " + Math.round((reads / cacheable) * 100) + "%");
  }

  let plan = "subscription";
  try {
    plan = loadConfig().plan || "subscription";
  } catch {
    plan = "subscription";
  }
  const cost = s.cost && s.cost.total_cost_usd;
  if (plan === "api" && typeof cost === "number" && cost > 0) parts.push("$" + cost.toFixed(2));

  const dir = s.workspace && s.workspace.current_dir;
  if (dir) parts.push(path.basename(dir));

  process.stdout.write(parts.join("  ·  "));
}

main().catch(() => {
  process.stdout.write("sip");
});
