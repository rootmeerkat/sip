#!/usr/bin/env node
import fs from "node:fs";
import { loadConfig } from "../src/config.mjs";
import { evaluateRead } from "../src/dedupe.mjs";
import { recordSaving } from "../src/ledger.mjs";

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
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }

  const config = loadConfig();
  const cwd = payload.cwd || (payload.workspace && payload.workspace.current_dir);
  const project = cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() : undefined;

  let dd = null;
  try {
    dd = evaluateRead(payload, config);
  } catch {
    dd = null;
  }
  if (dd && dd.deny) {
    const rate = config.estimateInputRate || 3;
    recordSaving({
      ts: new Date().toISOString(),
      project,
      tool: payload.tool_name,
      action: "dedupe",
      path: payload.tool_input && payload.tool_input.file_path,
      bytesBefore: dd.bytes,
      bytesAfter: 0,
      tokensSaved: dd.tokensSaved,
      dollarsSaved: (dd.tokensSaved * rate) / 1e6
    });
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: dd.reason
        }
      })
    );
    return;
  }

  const caps = config.preToolCaps || {};
  if (!caps.enabled) return;
  if (payload.tool_name !== "Read") return;

  const input = payload.tool_input || {};
  const max = caps.readMaxLines || 2000;
  if (typeof input.limit === "number" && input.limit <= max) return;

  let saved = 0;
  try {
    const lines = fs.readFileSync(input.file_path, "utf8").split("\n");
    if (lines.length > max) saved = lines.slice(max).join("\n").length;
  } catch {
    saved = 0;
  }
  if (saved > 0) {
    const rate = config.estimateInputRate || 3;
    const tokensSaved = Math.round(saved / 4);
    recordSaving({
      ts: new Date().toISOString(),
      project,
      tool: "Read",
      action: "cap",
      path: input.file_path,
      bytesBefore: saved,
      bytesAfter: 0,
      tokensSaved,
      dollarsSaved: (tokensSaved * rate) / 1e6
    });
  }

  const updatedInput = { ...input, limit: max };
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput
      }
    })
  );
}

main().catch(() => {});
