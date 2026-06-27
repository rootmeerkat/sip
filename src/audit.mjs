import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { claudeDir, claudeSettingsFile } from "./paths.mjs";
import { loadConfig } from "./config.mjs";
import { collectMessages } from "./logs.mjs";
import * as f from "./format.mjs";

const BIG_TOKENS = 4000;

function estTokens(bytes) {
  return Math.ceil(bytes / 4);
}

function fileSize(p) {
  try {
    const s = fs.statSync(p);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function mcpFrom(file) {
  const j = readJson(file);
  if (!j) return [];
  return Object.keys(j.mcpServers || j.servers || {});
}

function classifyPlugins(settings) {
  const enabled = settings && settings.enabledPlugins ? settings.enabledPlugins : {};
  const mcp = [];
  const other = [];
  for (const key of Object.keys(enabled)) {
    if (!enabled[key]) continue;
    const name = key.split("@")[0];
    if (/mcp/i.test(name)) mcp.push(name);
    else other.push(name);
  }
  return { mcp, other };
}

function dollar(plan, n) {
  const s = "$" + (Number(n) || 0).toFixed(2);
  return plan === "api" ? s : "≈" + s;
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export async function runAudit(flags = {}) {
  const config = loadConfig();
  const plan = config.plan || "subscription";
  const rate = config.estimateInputRate || 3;
  const writeMult = config.cacheWriteMultiplier || 1.25;
  const perSessionCost = (tok) => (tok * rate * writeMult) / 1e6;

  const settings = readJson(claudeSettingsFile) || {};
  const effort = settings.effortLevel || null;
  const plugins = classifyPlugins(settings);

  const messages = await collectMessages();
  const cwds = new Set();
  for (const m of messages) if (m.cwd && fs.existsSync(m.cwd)) cwds.add(m.cwd);
  if (fs.existsSync(process.cwd())) cwds.add(process.cwd());

  const globalMd = path.join(claudeDir, "CLAUDE.md");
  const globalTokens = estTokens(fileSize(globalMd) || 0);

  const classicMcp = new Set([...mcpFrom(path.join(os.homedir(), ".claude.json")), ...mcpFrom(claudeSettingsFile)]);

  const projects = [];
  for (const dir of cwds) {
    let bytes = 0;
    for (const name of ["CLAUDE.md", "CLAUDE.local.md"]) {
      const s = fileSize(path.join(dir, name));
      if (s != null) bytes += s;
    }
    for (const n of mcpFrom(path.join(dir, ".mcp.json"))) classicMcp.add(n);
    if (bytes > 0) projects.push({ name: path.basename(dir), tokens: estTokens(bytes) });
  }
  projects.sort((a, b) => b.tokens - a.tokens);

  if (flags.json) {
    process.stdout.write(
      JSON.stringify(
        {
          note: "CLAUDE.md token counts are estimates (bytes/4); MCP/plugin tool-schema tokens are not measured locally",
          textContext: { globalTokens, projects },
          mcpServersConfig: [...classicMcp],
          pluginsMcp: plugins.mcp,
          pluginsOther: plugins.other,
          effortLevel: effort
        },
        null,
        2
      ) + "\n"
    );
    return;
  }

  const out = [];
  out.push("");
  out.push("  " + f.bold("SIP AUDIT") + "  " + f.dim("·  what loads into every chat"));
  out.push("");

  out.push("  " + f.bold("text context") + f.dim("  (CLAUDE.md — re-cached every session)"));
  out.push("  " + f.padRight("global", 20) + f.padLeft(f.tokens(globalTokens) + " tok", 11) + f.dim("  ~/.claude/CLAUDE.md"));
  if (projects.length) {
    for (const p of projects) {
      const withGlobal = p.tokens + globalTokens;
      const flag = withGlobal >= BIG_TOKENS ? f.yellow(" ⚠") : "";
      out.push("  " + f.padRight(truncate(p.name, 20), 20) + f.padLeft(f.tokens(withGlobal) + " tok", 11) + "  " + f.padLeft(dollar(plan, perSessionCost(withGlobal)), 9) + f.dim("/chat") + flag);
    }
  } else {
    out.push("  " + f.dim("per project          none found"));
  }
  out.push("");

  out.push("  " + f.bold("fixed tooling") + f.dim("  (tool schemas load into every session)"));
  out.push("  " + f.padRight("MCP servers", 20) + f.dim(classicMcp.size ? [...classicMcp].join(", ") : "none configured"));
  if (plugins.mcp.length) out.push("  " + f.padRight("MCP plugins", 20) + f.yellow(plugins.mcp.join(", ")) + f.dim("  loads tool defs every session"));
  if (plugins.other.length) out.push("  " + f.padRight("other plugins", 20) + f.dim(plugins.other.join(", ")));
  out.push("");

  if (effort) {
    const hot = effort === "xhigh" || effort === "max";
    out.push("  " + f.bold("model effort") + "        " + (hot ? f.yellow(effort) : f.green(effort)) + (hot ? f.dim("  ⚠ maximizes thinking — billed as output") : ""));
    out.push("");
  }

  out.push("  " + f.bold("takeaways"));
  if (globalTokens < BIG_TOKENS && !projects.some((p) => p.tokens + globalTokens >= BIG_TOKENS)) {
    out.push("  " + f.green("✓") + " text context is lean — no CLAUDE.md tax worth trimming");
  } else {
    if (globalTokens >= BIG_TOKENS) out.push("  " + f.yellow("·") + " global CLAUDE.md is " + f.tokens(globalTokens) + " tok and rides in every chat — trim it first");
    for (const p of projects.filter((p) => p.tokens + globalTokens >= BIG_TOKENS).slice(0, 4)) {
      out.push("  " + f.yellow("·") + " " + p.name + " carries " + f.tokens(p.tokens + globalTokens) + " tok of base context per chat");
    }
  }
  for (const m of plugins.mcp) {
    out.push("  " + f.yellow("·") + " " + m + " loads its tool schemas into every session — disable it when you're not using it");
  }
  if (effort === "xhigh" || effort === "max") {
    out.push("  " + f.yellow("·") + " effort " + effort + " is great for hard tasks but pricey for routine ones — `high`/`medium` cut output tokens (see `sip stats` output line)");
  }
  out.push("");
  out.push("  " + f.dim("CLAUDE.md counts are estimates (bytes ÷ 4); MCP/plugin schema tokens not counted locally"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}
