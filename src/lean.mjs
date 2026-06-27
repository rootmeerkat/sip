import fs from "node:fs";
import path from "node:path";
import { sipConfigFile } from "./paths.mjs";
import { loadConfig } from "./config.mjs";
import { collectMessages } from "./logs.mjs";
import { rateFor } from "./pricing.mjs";
import { LEVELS, findLevel, levelKeys } from "./levels.mjs";
import * as f from "./format.mjs";

async function baseline(config) {
  const cutoff = Date.now() - 30 * 86400000;
  const messages = await collectMessages();
  let tokens = 0;
  let dollars = 0;
  for (const m of messages) {
    if (m.timestamp && new Date(m.timestamp).getTime() < cutoff) continue;
    const rate = rateFor(m.model, config.rates);
    tokens += m.usage.output_tokens;
    dollars += (m.usage.output_tokens * rate.output) / 1e6;
  }
  return { tokens, dollars };
}

function setLevel(key) {
  let user = {};
  try {
    user = JSON.parse(fs.readFileSync(sipConfigFile, "utf8")) || {};
  } catch {
    user = {};
  }
  user.output = { ...(user.output || {}), level: key };
  fs.mkdirSync(path.dirname(sipConfigFile), { recursive: true });
  fs.writeFileSync(sipConfigFile, JSON.stringify(user, null, 2) + "\n");
}

function dollar(plan, n) {
  const s = "$" + (Number(n) || 0).toFixed(2);
  return plan === "api" ? s : "≈" + s;
}

export async function runLean(flags = {}, argv = []) {
  const config = loadConfig();
  const plan = config.plan || "subscription";
  const current = (config.output && config.output.level) || "normal";
  const target = argv[1];

  if (target) {
    const level = findLevel(target);
    if (!level) {
      process.stderr.write("sip: unknown level '" + target + "'. options: " + levelKeys().join(", ") + "\n");
      process.exit(1);
    }
    setLevel(level.key);
    const out = ["", "  " + f.green("✓ output level set to ") + f.bold(level.key)];
    if (level.directive) {
      out.push("  " + f.dim("injected at the start of each new session:"));
      out.push("  " + f.dim('"' + level.directive + '"'));
    } else {
      out.push("  " + f.dim("full detail — no brevity directive injected"));
    }
    out.push("");
    out.push("  " + f.dim("applies to new sessions. trims VISIBLE output only —"));
    out.push("  " + f.dim("pair with /effort to also cut thinking tokens."));
    out.push("");
    process.stdout.write(out.join("\n") + "\n");
    return;
  }

  const base = await baseline(config);
  const out = [];
  out.push("");
  out.push("  " + f.bold("SIP LEAN") + "  " + f.dim("·  output verbosity  ·  ~30d output " + f.tokens(base.tokens) + " tok " + dollar(plan, base.dollars)));
  out.push("  " + f.dim(f.rule(50)));
  out.push("  " + f.dim(f.padRight("level", 12) + f.padRight("est cut", 10) + "est save/30d"));
  for (const level of LEVELS) {
    const active = level.key === current;
    const cut = level.est === 0 ? "—" : "~" + Math.round(level.est * 100) + "%";
    const save = level.est === 0 ? "—" : dollar(plan, base.dollars * level.est);
    const body = f.padRight(level.key, 12) + f.padRight(cut, 10) + f.padRight(save, 12);
    const marker = active ? f.green("← active") : level.note ? f.dim(level.note) : "";
    out.push("  " + (active ? f.bold(body) : body) + marker);
  }
  out.push("");
  out.push("  " + f.cyan("sip lean <level>") + f.dim("   set it (applies to new sessions)"));
  out.push("  " + f.dim("estimates only — `sip stats` shows the real output line as you use it"));
  out.push("  " + f.dim("output-only; combine with /effort medium to cut thinking too"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}
