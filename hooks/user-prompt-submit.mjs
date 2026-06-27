#!/usr/bin/env node

import { loadConfig } from "../src/config.mjs";
import { findLevel } from "../src/levels.mjs";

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
  await readStdin();
  let config;
  try {
    config = loadConfig();
  } catch {
    return;
  }
  const parts = [];

  const key = (config.output && config.output.level) || "normal";
  const level = findLevel(key);
  if (level && level.directive) parts.push("[sip lean] Keep this active for THIS reply: " + level.directive);

  if (config.routing && config.routing.enabled) {
    parts.push(
      "[sip routing] Conserve the expensive model by delegating cheap stages to the scout subagents: " +
        "use the `sip-explorer` agent to locate relevant files and return condensed context BEFORE reading the repo yourself; " +
        "for non-trivial changes get a plan from `sip-planner`; after editing, run `sip-validator` on the diff. " +
        "Reserve your own effort for code synthesis and final reasoning. Skip delegation for trivial one-file changes where it would just add overhead."
    );
  }

  if (!parts.length) return;

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: parts.join("\n\n")
      }
    })
  );
}

main().catch(() => {});
