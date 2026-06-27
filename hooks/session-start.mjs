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
  const key = (config.output && config.output.level) || "normal";
  const level = findLevel(key);
  if (!level || !level.directive) return;

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: "[sip lean] Output style for this session: " + level.directive
      }
    })
  );
}

main().catch(() => {});
