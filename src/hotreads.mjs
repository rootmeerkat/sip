import { loadConfig } from "./config.mjs";
import { readLedger } from "./ledger.mjs";
import * as f from "./format.mjs";

const ACTION_LABEL = {
  dedupe: "skipped re-read of unchanged file",
  readdup: "identical re-read collapsed",
  diff: "changed re-read sent as diff",
  outdup: "repeat command output collapsed",
  cap: "oversized read clamped",
  compress: "lossless output cleanup"
};

function shortPath(p) {
  if (!p) return "(unknown)";
  const segs = String(p).split(/[\\/]/).filter(Boolean);
  return segs.slice(-2).join("/") || p;
}

function cutoffMs(flags) {
  if (flags.since) return new Date(flags.since).getTime();
  const days = flags.days ? Number(flags.days) : 30;
  return Date.now() - days * 86400000;
}

function dollar(plan, n) {
  return (plan === "api" ? "" : "≈") + "$" + (Number(n) || 0).toFixed(2);
}

export async function runHotreads(flags = {}) {
  const config = loadConfig();
  const plan = config.plan || "subscription";
  const cut = cutoffMs(flags);
  const ledger = await readLedger();

  const byFile = new Map();
  const byAction = new Map();
  let totalTok = 0;
  let totalDollars = 0;

  for (const e of ledger) {
    if (e.ts && new Date(e.ts).getTime() < cut) continue;
    const tok = e.tokensSaved || 0;
    const dol = e.dollarsSaved || 0;
    totalTok += tok;
    totalDollars += dol;

    const a = byAction.get(e.action) || { count: 0, tokens: 0 };
    a.count++;
    a.tokens += tok;
    byAction.set(e.action, a);

    if (e.path && (e.action === "dedupe" || e.action === "readdup" || e.action === "diff")) {
      const r = byFile.get(e.path) || { count: 0, tokens: 0 };
      r.count++;
      r.tokens += tok;
      byFile.set(e.path, r);
    }
  }

  if (flags.json) {
    process.stdout.write(
      JSON.stringify(
        {
          totalTokensSaved: totalTok,
          totalDollarsSaved: Math.round(totalDollars * 100) / 100,
          byAction: Object.fromEntries(byAction),
          topFiles: [...byFile.entries()].sort((a, b) => b[1].count - a[1].count).map(([path, v]) => ({ path, ...v }))
        },
        null,
        2
      ) + "\n"
    );
    return;
  }

  const days = flags.since ? "since " + flags.since : "last " + (flags.days ? Number(flags.days) : 30) + " days";
  const out = [];
  out.push("");
  out.push("  " + f.bold("SIP HOT READS") + "  " + f.dim("·  files Sip stopped re-sending  ·  " + days));
  out.push("  " + f.dim(f.rule(52)));

  const files = [...byFile.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 15);
  if (files.length) {
    out.push("  " + f.dim(f.padRight("file", 34) + f.padLeft("re-reads", 9) + f.padLeft("tok saved", 11)));
    for (const [p, v] of files) {
      out.push("  " + f.padRight(shortPath(p), 34) + f.padLeft(String(v.count), 9) + f.padLeft(f.tokens(v.tokens), 11));
    }
  } else {
    out.push("  " + f.yellow("no re-reads recorded yet") + f.dim("  (the dedupe/diff hooks log here as you work)"));
  }
  out.push("");

  out.push("  " + f.bold("savings by action"));
  const order = ["dedupe", "readdup", "diff", "outdup", "cap", "compress"];
  const actions = [...byAction.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  for (const a of actions) {
    const v = byAction.get(a);
    out.push(
      "  " + f.padRight(a, 10) + f.padLeft(String(v.count) + "×", 7) + f.padLeft(f.tokens(v.tokens) + " tok", 12) + f.dim("  " + (ACTION_LABEL[a] || ""))
    );
  }
  out.push("  " + f.dim(f.rule(52)));
  out.push("  " + f.green(f.padRight("sip cut", 10) + f.padLeft("", 7) + f.padLeft(f.tokens(totalTok) + " tok", 12)) + "  " + f.padLeft(dollar(plan, totalDollars), 9));
  out.push("");
  out.push("  " + f.dim("token/$ figures are byte-estimates; see the exact usage line in `sip stats`"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}
