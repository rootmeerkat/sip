#!/usr/bin/env node
import { loadConfig } from "../src/config.mjs";
import { collectMessages } from "../src/logs.mjs";
import { readLedger } from "../src/ledger.mjs";
import { summarize } from "../src/aggregate.mjs";
import * as f from "../src/format.mjs";
import { runInstall, runUninstall, runDoctor } from "../src/install.mjs";
import { runAudit } from "../src/audit.mjs";
import { runLean } from "../src/lean.mjs";
import { runDashboard } from "../src/dashboard.mjs";
import { runHotreads } from "../src/hotreads.mjs";
import { runRoles } from "../src/roles.mjs";

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args.flags[key] = next;
        i++;
      } else {
        args.flags[key] = true;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function sinceCutoff(flags) {
  if (flags.since) return new Date(flags.since);
  const days = flags.days ? Number(flags.days) : 30;
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

async function gather(flags) {
  const config = loadConfig();
  const cutoff = sinceCutoff(flags);
  const [messages, ledger] = await Promise.all([collectMessages(), readLedger()]);
  const acc = summarize(messages, {
    cutoffMs: cutoff.getTime(),
    project: flags.project || null,
    config,
    ledger
  });
  acc.cutoff = cutoff;
  return acc;
}

function topRows(map, n) {
  return [...map.entries()]
    .sort((a, b) => b[1].dollars - a[1].dollars)
    .slice(0, n);
}

function cacheHitRate(acc) {
  if (acc.cacheableTokens === 0) return 0;
  return (acc.cacheReadTokens / acc.cacheableTokens) * 100;
}

function rangeLabel(flags) {
  if (flags.since) return "since " + flags.since;
  const days = flags.days ? Number(flags.days) : 30;
  return "last " + days + " days";
}

function planOf(acc) {
  return (acc.config && acc.config.plan) || "subscription";
}

function dollar(acc, n) {
  const s = "$" + (Number(n) || 0).toFixed(2);
  return planOf(acc) === "api" ? s : "≈" + s;
}

function printStats(acc, flags) {
  const apiPlan = planOf(acc) === "api";

  if (flags.json) {
    process.stdout.write(
      JSON.stringify(
        {
          range: rangeLabel(flags),
          plan: planOf(acc),
          dollarsAre: apiPlan ? "actual_api_spend" : "api_rate_equivalent_not_your_bill",
          messages: acc.count,
          usage: { tokens: acc.spentTokens, dollars: round(acc.spentDollars) },
          output: { tokens: acc.output, dollars: round(acc.outputDollars) },
          cachingSaved_measuredNotCausedBySip: { tokens: acc.cacheSavedTokens, dollars: round(acc.cacheSavedDollars) },
          sipHooksCut: { tokens: acc.hookTokens, dollars: round(acc.hookDollars) },
          cacheHitRate: round(cacheHitRate(acc)),
          byProject: Object.fromEntries(acc.byProject),
          byModel: Object.fromEntries(acc.byModel)
        },
        null,
        2
      ) + "\n"
    );
    return;
  }

  const W = 50;
  const tag = apiPlan ? "" : "  ·  " + planOf(acc) + " plan";
  const out = [];
  out.push("");
  out.push("  " + f.bold("SIP") + "  " + f.dim("·  " + rangeLabel(flags) + tag));
  out.push("  " + f.dim(f.rule(W)));
  out.push("  " + f.padRight("usage", 10) + f.padLeft(f.tokens(acc.spentTokens) + " tok", 13) + "  " + f.padLeft(dollar(acc, acc.spentDollars), 10) + f.dim(apiPlan ? "  spent" : "  api-rate"));
  out.push("  " + f.padRight("· output", 10) + f.padLeft(f.tokens(acc.output) + " tok", 13) + "  " + f.padLeft(dollar(acc, acc.outputDollars), 10) + f.dim("  output is 5x input price"));
  out.push("  " + f.padRight("cache hit", 10) + f.padLeft(f.pct(cacheHitRate(acc)), 13));
  out.push("  " + f.padRight("messages", 10) + f.padLeft(String(acc.count), 13));
  out.push("  " + f.dim(f.rule(W)));
  out.push("  " + f.green(f.padRight("caching", 10) + f.padLeft(f.tokens(acc.cacheSavedTokens) + " tok", 13) + "  " + f.padLeft(dollar(acc, acc.cacheSavedDollars), 10)) + f.dim("  Claude Code does this; Sip measures"));
  out.push("  " + f.green(f.padRight("sip cut", 10) + f.padLeft(f.tokens(acc.hookTokens) + " tok", 13) + "  " + f.padLeft(dollar(acc, acc.hookDollars), 10)) + f.dim("  Sip's hooks removed this"));
  out.push("");
  if (!apiPlan) out.push("  " + f.dim(planOf(acc) + " plan: flat rate — $ figures are API-rate equivalents, not your bill"));
  out.push("");

  const projects = topRows(acc.byProject, 6);
  if (projects.length) {
    out.push("  " + f.bold("top projects"));
    for (const [name, v] of projects) {
      out.push("  " + f.padRight(truncate(name, 18), 19) + f.padLeft(f.tokens(v.tokens) + " tok", 13) + "  " + f.padLeft(dollar(acc, v.dollars), 10));
    }
    out.push("");
  }

  const models = topRows(acc.byModel, 6);
  if (models.length) {
    out.push("  " + f.bold("by model"));
    for (const [name, v] of models) {
      out.push("  " + f.padRight(truncate(name, 26), 27) + f.padLeft(f.tokens(v.tokens) + " tok", 11) + "  " + f.padLeft(dollar(acc, v.dollars), 10));
    }
    out.push("");
  }

  if (acc.count === 0) {
    out.push("  " + f.yellow("no usage found in range") + " " + f.dim("(try --days 90)"));
    out.push("");
  }

  process.stdout.write(out.join("\n") + "\n");
}

function printBreakdown(acc, flags, map, title) {
  if (flags.json) {
    process.stdout.write(JSON.stringify(Object.fromEntries(map), null, 2) + "\n");
    return;
  }
  const rows = topRows(map, 50);
  const out = ["", "  " + f.bold(title) + "  " + f.dim("·  " + rangeLabel(flags)), "  " + f.dim(f.rule(46))];
  for (const [name, v] of rows) {
    out.push("  " + f.padRight(truncate(name, 26), 27) + f.padLeft(f.tokens(v.tokens) + " tok", 11) + "  " + f.padLeft(dollar(acc, v.dollars), 10));
  }
  if (!rows.length) out.push("  " + f.yellow("no usage found in range"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function round(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function help() {
  const lines = [
    "",
    "  " + f.bold("sip") + "  " + f.dim("— token-saving edge tool + savings dashboard for Claude Code"),
    "",
    "  " + f.cyan("sip dashboard") + "    live, navigable terminal dashboard (alias: dash)",
    "  " + f.cyan("sip stats") + "        savings summary (default)",
    "  " + f.cyan("sip today") + "        usage since midnight",
    "  " + f.cyan("sip projects") + "     breakdown by project",
    "  " + f.cyan("sip models") + "       breakdown by model",
    "  " + f.cyan("sip audit") + "        find context that taxes every chat (CLAUDE.md, MCP)",
    "  " + f.cyan("sip hotreads") + "     files Sip stopped re-sending (dedupe/diff savings)",
    "  " + f.cyan("sip roles") + "        cheap-model routing: who explores/plans/validates",
    "  " + f.cyan("sip lean [level]") + " output verbosity slider: normal|brief|terse|minimal|caveman",
    "  " + f.cyan("sip install") + "      wire hooks + statusline into Claude Code",
    "  " + f.cyan("sip uninstall") + "    remove Sip from Claude Code settings",
    "  " + f.cyan("sip doctor") + "       check install + data health",
    "",
    "  " + f.dim("flags: --days N  --since YYYY-MM-DD  --project NAME  --json"),
    ""
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = args._[0] || "stats";

  if (args.flags.help || cmd === "help") return help();

  if (cmd === "dashboard" || cmd === "dash") return runDashboard(args.flags);
  if (cmd === "install") return runInstall(args.flags);
  if (cmd === "uninstall") return runUninstall(args.flags);
  if (cmd === "doctor") return runDoctor(args.flags);
  if (cmd === "audit") return runAudit(args.flags);
  if (cmd === "hotreads" || cmd === "reads") return runHotreads(args.flags);
  if (cmd === "roles") return runRoles(args.flags, args._);
  if (cmd === "lean") return runLean(args.flags, args._);

  if (cmd === "today") {
    const d = new Date();
    args.flags.since = d.toISOString().slice(0, 10);
  }

  const acc = await gather(args.flags);

  if (cmd === "projects") return printBreakdown(acc, args.flags, acc.byProject, "projects");
  if (cmd === "models") return printBreakdown(acc, args.flags, acc.byModel, "models");
  return printStats(acc, args.flags);
}

main().catch((err) => {
  process.stderr.write("sip: " + (err && err.message ? err.message : String(err)) + "\n");
  process.exit(1);
});
