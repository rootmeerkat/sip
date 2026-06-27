import fs from "node:fs";
import path from "node:path";
import {
  claudeSettingsFile,
  claudeProjectsDir,
  sipDir,
  sipConfigFile,
  sipLedgerFile,
  sipBackupDir,
  hookScript
} from "./paths.mjs";
import { listSessionFiles } from "./logs.mjs";
import { readLedger } from "./ledger.mjs";
import { loadConfig } from "./config.mjs";
import { installAgents, removeAgents, agentsInstalled, ROLES, roleModel } from "./agents.mjs";
import * as f from "./format.mjs";

const SIP_SCRIPTS = [
  "post-tool-use.mjs",
  "pre-tool-use.mjs",
  "statusline.mjs",
  "session-start.mjs",
  "user-prompt-submit.mjs"
];

function nodeCommand(name) {
  return `node "${hookScript(name)}"`;
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(claudeSettingsFile, "utf8"));
  } catch {
    return {};
  }
}

function backupSettings() {
  if (!fs.existsSync(claudeSettingsFile)) return null;
  fs.mkdirSync(sipBackupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(sipBackupDir, `settings-${stamp}.json`);
  fs.copyFileSync(claudeSettingsFile, dest);
  return dest;
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(claudeSettingsFile), { recursive: true });
  fs.writeFileSync(claudeSettingsFile, JSON.stringify(settings, null, 2) + "\n");
}

function isSipCommand(cmd) {
  return typeof cmd === "string" && SIP_SCRIPTS.some((s) => cmd.includes(s));
}

function isSipGroup(group) {
  return Array.isArray(group?.hooks) && group.hooks.some((h) => isSipCommand(h?.command));
}

function stripSipGroups(settings) {
  if (!settings.hooks) return;
  for (const event of Object.keys(settings.hooks)) {
    if (!Array.isArray(settings.hooks[event])) continue;
    settings.hooks[event] = settings.hooks[event].filter((g) => !isSipGroup(g));
    if (settings.hooks[event].length === 0) delete settings.hooks[event];
  }
  if (settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
}

function addGroup(settings, event, matcher, scriptName) {
  settings.hooks = settings.hooks || {};
  settings.hooks[event] = settings.hooks[event] || [];
  settings.hooks[event].push({
    matcher,
    hooks: [{ type: "command", command: nodeCommand(scriptName), timeout: 10 }]
  });
}

function seedConfig() {
  fs.mkdirSync(sipDir, { recursive: true });
  if (!fs.existsSync(sipConfigFile)) {
    fs.writeFileSync(sipConfigFile, "{}\n");
  }
  if (!fs.existsSync(sipLedgerFile)) {
    fs.writeFileSync(sipLedgerFile, "");
  }
}

function enableCaps() {
  let user = {};
  try {
    user = JSON.parse(fs.readFileSync(sipConfigFile, "utf8")) || {};
  } catch {
    user = {};
  }
  user.preToolCaps = { ...(user.preToolCaps || {}), enabled: true };
  fs.writeFileSync(sipConfigFile, JSON.stringify(user, null, 2) + "\n");
}

export function runInstall(flags = {}) {
  seedConfig();
  const config = loadConfig();
  const compTools = (config.compression && config.compression.tools) || ["Bash"];

  const postTools = [...new Set([...compTools, "Read", "Edit", "Write", "MultiEdit"])];
  const matcher = postTools.join("|") || "Bash";

  const settings = readSettings();
  const backup = backupSettings();
  stripSipGroups(settings);

  addGroup(settings, "PostToolUse", matcher, "post-tool-use.mjs");
  addGroup(settings, "SessionStart", "", "session-start.mjs");
  addGroup(settings, "UserPromptSubmit", "", "user-prompt-submit.mjs");

  addGroup(settings, "PreToolUse", "Read", "pre-tool-use.mjs");
  if (flags["with-caps"]) enableCaps();
  settings.statusLine = { type: "command", command: nodeCommand("statusline.mjs"), padding: 0 };

  writeSettings(settings);

  const routingOn = !!(config.routing && config.routing.enabled);
  if (routingOn) installAgents(config);

  const out = [];
  out.push("");
  out.push("  " + f.green("✓ Sip installed"));
  out.push("  " + f.dim("settings: ") + claudeSettingsFile);
  if (backup) out.push("  " + f.dim("backup:   ") + backup);
  out.push("  " + f.dim("config:   ") + sipConfigFile);
  out.push("");
  const level = (config.output && config.output.level) || "normal";
  const dedupeOn = !(config.dedupe && config.dedupe.enabled === false);
  const diffOn = !(config.diffReads && config.diffReads.enabled === false);
  const odOn = !(config.outputDedupe && config.outputDedupe.enabled === false);
  out.push("  " + f.bold("active now:"));
  out.push("  " + "tool-output compression on " + compTools.join(", ") + "  " + f.dim("(lossless)"));
  out.push("  " + "read-dedupe " + (dedupeOn ? f.green("on") : f.dim("off")) + f.dim("  (skips re-reads of unchanged files)"));
  out.push("  " + "diff-on-change reads " + (diffOn ? f.green("on") : f.dim("off")) + f.dim("  (re-read of changed file → just the diff)"));
  out.push("  " + "output-dedupe " + (odOn ? f.green("on") : f.dim("off")) + f.dim("  (repeat Bash/Grep output → pointer)"));
  out.push("  " + "sticky brevity " + f.dim("(re-applied every prompt, not just at session start)"));
  out.push("  " + "live statusline (model · context · cache)");
  out.push("  " + "output verbosity: " + f.bold(level) + f.dim(level === "normal" ? "  (set with `sip lean`)" : "  (via `sip lean`)"));
  if (routingOn) out.push("  " + "model routing " + f.green("on") + f.dim("  (" + ROLES.map((r) => r + "=" + roleModel(config, r)).join(", ") + ")"));
  else out.push("  " + f.dim("model routing off — enable in dashboard (o) or `sip roles on`"));
  const capsOn = flags["with-caps"] || !!(config.preToolCaps && config.preToolCaps.enabled);
  if (capsOn) out.push("  " + "read caps " + f.green("on") + f.dim("  (max " + ((config.preToolCaps && config.preToolCaps.readMaxLines) || 2000) + " lines/Read)"));
  else out.push("  " + f.dim("read caps off — reinstall with --with-caps to add them"));
  out.push("");
  out.push("  " + f.dim("restart Claude Code, then run ") + f.cyan("sip dashboard"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}

export function runUninstall() {
  const settings = readSettings();
  const backup = backupSettings();
  stripSipGroups(settings);
  if (isSipCommand(settings.statusLine?.command)) delete settings.statusLine;
  writeSettings(settings);
  removeAgents();

  const out = [
    "",
    "  " + f.green("✓ Sip removed from Claude Code settings"),
    backup ? "  " + f.dim("backup: ") + backup : "",
    "  " + f.dim("~/.sip (config + ledger) left intact; delete it manually to fully remove"),
    ""
  ].filter(Boolean);
  process.stdout.write(out.join("\n") + "\n");
}

export async function runDoctor() {
  const settings = readSettings();
  const hooksBlock = settings.hooks || {};
  const post = (hooksBlock.PostToolUse || []).some(isSipGroup);
  const pre = (hooksBlock.PreToolUse || []).some(isSipGroup);
  const ups = (hooksBlock.UserPromptSubmit || []).some(isSipGroup);
  const status = isSipCommand(settings.statusLine?.command);
  const cfg = loadConfig();
  const dedupeOn = !(cfg.dedupe && cfg.dedupe.enabled === false);
  const capsOn = !!(cfg.preToolCaps && cfg.preToolCaps.enabled);

  const files = listSessionFiles();
  const projectsOk = fs.existsSync(claudeProjectsDir);
  const ledger = await readLedger();
  const ledgerTokens = ledger.reduce((s, e) => s + (e.tokensSaved || 0), 0);

  const mark = (ok) => (ok ? f.green("✓") : f.yellow("·"));
  const out = [];
  out.push("");
  out.push("  " + f.bold("sip doctor"));
  out.push("  " + f.dim(f.rule(40)));
  out.push("  " + mark(process.versions.node) + " node " + process.versions.node);
  out.push("  " + mark(projectsOk) + " logs dir   " + f.dim(claudeProjectsDir));
  out.push("  " + mark(files.length > 0) + " sessions   " + files.length + " jsonl files");
  out.push("  " + mark(fs.existsSync(sipConfigFile)) + " config     " + f.dim(sipConfigFile));
  out.push("  " + mark(post) + " hook       PostToolUse compression " + (post ? "" : f.dim("(run: sip install)")));
  out.push("  " + mark(ups) + " hook       UserPromptSubmit brevity " + (ups ? "" : f.dim("(run: sip install)")));
  out.push("  " + mark(pre) + " hook       PreToolUse " + (pre ? f.dim("dedupe " + (dedupeOn ? "on" : "off") + " · caps " + (capsOn ? "on" : "off")) : f.dim("(run: sip install)")));
  out.push("  " + mark(status) + " statusline " + (status ? "" : f.dim("(run: sip install)")));
  const routingOn = !!(cfg.routing && cfg.routing.enabled);
  out.push("  " + mark(routingOn && agentsInstalled()) + " routing    " + (routingOn ? (agentsInstalled() ? "on · " + ROLES.map((r) => roleModel(cfg, r)).join("/") : f.yellow("enabled but agents missing — run sip install")) : f.dim("off (sip roles on)")));
  out.push("  " + mark(ledger.length > 0) + " ledger     " + ledger.length + " entries · " + f.tokens(ledgerTokens) + " tok trimmed");
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}
