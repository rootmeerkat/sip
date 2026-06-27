import { loadConfig, updateUserConfig } from "./config.mjs";
import { readLedger } from "./ledger.mjs";
import { makeLoader, summarize, cacheHitRate, activeSessions } from "./aggregate.mjs";
import { levelKeys, findLevel } from "./levels.mjs";
import { installAgents, removeAgents, ROLES, roleModel } from "./agents.mjs";
import * as f from "./format.mjs";

const ROLE_MODELS = ["haiku", "sonnet", "opus"];

const useColor = process.env.NO_COLOR === undefined && process.stdout.isTTY;
const TABS = ["Overview", "Projects", "Models", "Live", "Savings"];
const ACTION_LABEL = {
  dedupe: "skipped re-read of unchanged file",
  readdup: "identical re-read collapsed",
  diff: "changed re-read sent as diff",
  outdup: "repeat command output collapsed",
  cap: "oversized read clamped",
  compress: "lossless output cleanup"
};
const ACTION_ORDER = ["dedupe", "readdup", "diff", "outdup", "cap", "compress"];

function bumpAction(map, action, tok) {
  const a = map.get(action) || { count: 0, tokens: 0 };
  a.count++;
  a.tokens += tok;
  map.set(action, a);
}

function aggregateLedger(ledger, cutoffMs) {
  const byAction = new Map();
  const byFile = new Map();
  const byProject = new Map();
  let tok = 0;
  let dollars = 0;
  for (const e of ledger) {
    if (cutoffMs && e.ts && new Date(e.ts).getTime() < cutoffMs) continue;
    const t = e.tokensSaved || 0;
    tok += t;
    dollars += e.dollarsSaved || 0;
    bumpAction(byAction, e.action, t);
    const pname = e.project || "unknown";
    let p = byProject.get(pname);
    if (!p) {
      p = { tok: 0, byAction: new Map() };
      byProject.set(pname, p);
    }
    p.tok += t;
    bumpAction(p.byAction, e.action, t);
    if (e.path && ["dedupe", "readdup", "diff", "cap"].includes(e.action)) {
      const r = byFile.get(e.path) || { count: 0, tokens: 0 };
      r.count++;
      r.tokens += t;
      byFile.set(e.path, r);
    }
  }
  return { byAction, byFile, byProject, tok, dollars };
}
const RANGES = [7, 30, 90, 365];
const REFRESH_MS = 2500;
const SPARK = "▁▂▃▄▅▆▇█";

const inv = (s) => (useColor ? "\x1b[7m" + s + "\x1b[0m" : "> " + s);
const ESC_RE = /\x1b\[[0-9;]*m/g;
const visLen = (s) => s.replace(ESC_RE, "").length;
function padTo(s, w) {
  const pad = w - visLen(s);
  return pad > 0 ? s + " ".repeat(pad) : s;
}
function fitW() {
  return Math.min(process.stdout.columns || 90, 96);
}
function fitRows() {
  return Math.max(12, (process.stdout.rows || 30));
}

function sparkline(values, n = 16) {
  const v = values.slice(-n);
  if (!v.length) return "";
  const max = Math.max(...v, 1);
  return v.map((x) => SPARK[Math.min(SPARK.length - 1, Math.round((x / max) * (SPARK.length - 1)))]).join("");
}

function bar(value, max, width) {
  if (max <= 0) return "";
  const n = Math.round((value / max) * width);
  return "█".repeat(Math.max(0, n));
}

function relTime(ms, now) {
  if (!ms) return "—";
  const d = Math.max(0, now - ms);
  if (d < 45000) return "just now";
  const m = Math.round(d / 60000);
  if (m < 60) return m + "m ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  return Math.round(h / 24) + "d ago";
}

function trunc(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function spendSeries(byDay, days, now) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now - i * 86400000).toISOString().slice(0, 10);
    out.push((byDay.get(d) || { tokens: 0 }).tokens);
  }
  return out;
}

export async function runDashboard() {
  if (!process.stdout.isTTY || !process.stdin.isTTY) {
    process.stderr.write("sip dashboard needs an interactive terminal. Use `sip stats`/`--json` for headless output.\n");
    process.exit(1);
  }

  const config = loadConfig();

  const load = makeLoader();
  const state = { tab: 0, rangeIdx: 1, detail: null, sel: [0, 0, 0, 0], scroll: [0, 0, 0, 0] };
  let data = { records: [], mtimes: new Map() };
  let ledger = [];

  async function refresh() {
    data = await load();
    ledger = await readLedger();
  }

  function rowCount(acc, sessions) {
    if (state.tab === 1) return acc.byProject.size;
    if (state.tab === 2) return acc.byModel.size;
    if (state.tab === 3) return sessions.length;
    return 0;
  }

  function render() {
    const now = Date.now();
    const days = RANGES[state.rangeIdx];
    const cutoffMs = now - days * 86400000;
    const live = loadConfig();
    const acc = summarize(data.records, { cutoffMs, config, ledger });
    const sessions = activeSessions(data.records, data.mtimes, 90000, now);
    const anyLive = sessions.some((s) => s.live);
    const W = fitW();
    const rule = f.dim("─".repeat(W));
    const lines = [];

    const rangeLbl = "last " + days + "d";
    const clock = new Date(now).toTimeString().slice(0, 8);
    const liveTag = anyLive ? f.green("● live") : f.dim("○ idle");
    const head = "  " + f.bold("SIP DASHBOARD") + "   " + f.dim(rangeLbl);
    lines.push(padTo(head, W - 18) + liveTag + f.dim("  " + clock));
    lines.push(rule);

    let tabRow = "  ";
    TABS.forEach((t, i) => {
      const label = " " + t + " ";
      tabRow += (i === state.tab ? (useColor ? "\x1b[7m" + label + "\x1b[0m" : "[" + t + "]") : f.dim(label)) + " ";
    });
    const hint = state.detail ? "◄ esc back" : state.tab === 1 ? "⏎ open" : "↑↓ move";
    lines.push(padTo(tabRow, W - hint.length - 2) + f.dim(hint));
    lines.push(rule);

    const bodyRows = fitRows() - lines.length - 3;
    const ag = aggregateLedger(ledger, cutoffMs);
    let body = [];
    if (state.detail) body = renderDetail(acc, ag, state.detail, days, now, W);
    else if (state.tab === 0) body = renderOverview(acc, days, now, W);
    else if (state.tab === 1) body = renderList(acc.byProject, state, W, bodyRows, "project");
    else if (state.tab === 2) body = renderList(acc.byModel, state, W, bodyRows, "model");
    else if (state.tab === 3) body = renderLive(sessions, now, W);
    else body = renderSavings(acc, ag, days, W, live);

    for (const l of body.slice(0, bodyRows)) lines.push(l);
    while (lines.length < fitRows() - 3) lines.push("");

    const onOff = (b) => (b ? f.green("on") : f.dim("off"));
    const leanLvl = (live.output && live.output.level) || "normal";
    const ded = !(live.dedupe && live.dedupe.enabled === false);
    const dif = !(live.diffReads && live.diffReads.enabled === false);
    const caps = !!(live.preToolCaps && live.preToolCaps.enabled);
    const strip =
      "  " + f.dim("settings  ") + "lean " + f.bold(leanLvl) + f.dim(" · ") +
      "dedupe " + onOff(ded) + f.dim(" · ") + "diff " + onOff(dif) + f.dim(" · ") + "caps " + onOff(caps);
    const editHint = "l lean · x dedupe · f diff · c caps";
    lines.push(padTo(strip, W - editHint.length - 2) + f.dim(editHint));

    lines.push(rule);
    const foot = state.detail
      ? "esc back · q quit · r refresh"
      : "tab/→ switch · ↑↓ select · ⏎ open · d range · r refresh · q quit";
    lines.push("  " + f.dim(foot));

    process.stdout.write("\x1b[H\x1b[2J" + lines.join("\n"));
    return { acc, sessions };
  }

  function renderOverview(acc, days, now, W) {
    const out = [];
    const row = (label, tok, note) =>
      "  " + f.padRight(label, 11) + f.padLeft(f.tokens(tok) + " tok", 13) + (note ? f.dim("  " + note) : "");
    out.push(row("usage", acc.spentTokens));
    out.push(row("· output", acc.output, "model replies"));
    out.push("  " + f.padRight("cache hit", 11) + f.padLeft(f.pct(cacheHitRate(acc)), 13));
    out.push("  " + f.padRight("messages", 11) + f.padLeft(String(acc.count), 13));
    out.push("");
    const lvl = (acc.config && acc.config.output && acc.config.output.level) || "normal";
    const lo = findLevel(lvl);
    const est = lo ? lo.est : 0;
    const leanTokens = Math.round(acc.output * est);
    const totalSaved = acc.routingTokens + leanTokens + acc.hookTokens;
    out.push(f.green(f.bold(row("total saved", totalSaved))) + f.dim("  routing + lean + cut"));
    out.push("");
    const series = spendSeries(acc.byDay, Math.min(days, 21), now);
    const avg = series.reduce((s, x) => s + x, 0) / (series.length || 1);
    out.push("  " + f.padRight("tokens/day", 11) + f.cyan(sparkline(series, 21)) + f.dim("   " + f.tokens(avg) + "/day avg"));
    out.push("");
    out.push("  " + f.bold("top projects") + f.dim("   (Tab → Projects to drill in)"));
    const rows = [...acc.byProject.entries()].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 6);
    const max = rows.length ? rows[0][1].tokens : 0;
    for (const [name, v] of rows) {
      out.push(
        "  " + f.padRight(trunc(name, 16), 17) + f.padLeft(f.tokens(v.tokens), 9) +
        "  " + f.cyan(bar(v.tokens, max, 18))
      );
    }
    if (!rows.length) out.push("  " + f.yellow("no usage in range") + f.dim("  (press d for a wider range)"));
    return out;
  }

  function renderList(map, state, W, bodyRows, kind) {
    const rows = [...map.entries()].sort((a, b) => b[1].tokens - a[1].tokens);
    const ti = state.tab;
    if (state.sel[ti] >= rows.length) state.sel[ti] = Math.max(0, rows.length - 1);
    const visible = Math.max(3, bodyRows - 2);
    if (state.sel[ti] < state.scroll[ti]) state.scroll[ti] = state.sel[ti];
    if (state.sel[ti] >= state.scroll[ti] + visible) state.scroll[ti] = state.sel[ti] - visible + 1;
    const max = rows.length ? rows[0][1].tokens : 0;
    const out = [];
    out.push("  " + f.dim(f.padRight(kind, 22) + f.padLeft("tokens", 9) + "   share"));
    const slice = rows.slice(state.scroll[ti], state.scroll[ti] + visible);
    slice.forEach(([name, v], i) => {
      const idx = state.scroll[ti] + i;
      const line =
        " " + f.padRight(trunc(name, 21), 22) + f.padLeft(f.tokens(v.tokens), 9) +
        "  " + bar(v.tokens, max, 16);
      out.push(idx === state.sel[ti] ? inv(padTo(line, W - 2)) : "  " + line.slice(1));
    });
    if (!rows.length) out.push("  " + f.yellow("no usage in range") + f.dim("  (press d for a wider range)"));
    else if (kind === "project") out.push("\n  " + f.dim("⏎ open " + trunc(rows[state.sel[ti]][0], 24) + " for its breakdown"));
    return out;
  }

  function renderDetail(acc, ag, name, days, now, W) {
    const p = acc.byProject.get(name);
    const out = [];
    out.push("  " + f.bold("◄ " + name));
    out.push("");
    if (!p) {
      out.push("  " + f.yellow("no usage for this project in range") + f.dim("  (press d to widen)"));
      return out;
    }
    const pair = (la, va, lb, vb) =>
      "  " + f.padRight(la, 12) + f.padRight(va, 18) + f.padRight(lb, 11) + vb;
    out.push(pair("last active", relTime(p.lastTs, now), "messages", String(p.count)));
    out.push(pair("tokens", f.tokens(p.tokens) + " tok", "output", f.tokens(p.output) + " tok"));
    out.push(pair("cache hit", f.pct(cacheHitRate(p)), "", ""));
    out.push("");

    const sp = ag.byProject.get(name);
    out.push("  " + f.green(f.bold("tokens saved   " + f.tokens(sp ? sp.tok : 0) + " tok")) + f.dim("  (sip cut, this project)"));
    if (sp && sp.byAction.size) {
      const acts = [...sp.byAction.keys()].sort((a, b) => ((ACTION_ORDER.indexOf(a) + 1 || 99) - (ACTION_ORDER.indexOf(b) + 1 || 99)));
      const amax = Math.max(1, ...[...sp.byAction.values()].map((v) => v.tokens));
      for (const a of acts) {
        const v = sp.byAction.get(a);
        out.push("  " + f.padRight(a, 9) + f.padLeft(v.count + "×", 6) + f.padLeft(f.tokens(v.tokens) + " tok", 11) + "  " + f.cyan(bar(v.tokens, amax, 10)) + f.dim("  " + (ACTION_LABEL[a] || "")));
      }
    } else {
      out.push("  " + f.dim("nothing cut here yet — grows as you work in this project"));
    }
    if (p.routingTokens > 0) {
      out.push("  " + f.green(f.padRight("routing", 9) + f.padLeft(f.tokens(p.routingTokens) + " tok cheaper", 18)) + f.dim("  vs main model"));
    }
    out.push("");
    const series = spendSeries(p.byDay, Math.min(days, 21), now);
    const avg = series.reduce((s, x) => s + x, 0) / (series.length || 1);
    out.push("  " + f.padRight("tokens/day", 12) + f.cyan(sparkline(series, 21)) + f.dim("   " + f.tokens(avg) + "/day avg"));
    out.push("");
    out.push("  " + f.bold("by model"));
    const mrows = [...(p.byModel || new Map()).entries()].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 6);
    const mmax = mrows.length ? mrows[0][1].tokens : 0;
    for (const [m, v] of mrows) {
      out.push("  " + f.padRight(trunc(m, 26), 27) + f.padLeft(f.tokens(v.tokens), 9) + "  " + f.cyan(bar(v.tokens, mmax, 14)));
    }
    out.push("");
    out.push("  " + f.bold("recent days"));
    const drows = [...(p.byDay || new Map()).entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 6);
    const dmax = drows.reduce((m, [, v]) => Math.max(m, v.tokens), 0);
    for (const [d, v] of drows) {
      out.push("  " + f.padRight(d, 13) + f.padLeft(f.tokens(v.tokens), 9) + "  " + f.cyan(bar(v.tokens, dmax, 18)));
    }
    return out;
  }

  function renderLive(sessions, now, W) {
    const out = [];
    out.push("  " + f.dim("sessions by recent activity — " + f.green("●") + f.dim(" = active in last 90s")));
    out.push("");
    out.push("  " + f.dim(f.padRight("", 2) + f.padRight("project", 20) + f.padRight("model", 20) + f.padLeft("tokens", 9) + "   last"));
    const top = sessions.slice(0, 18);
    for (const s of top) {
      const dot = s.live ? f.green("●") : f.dim("·");
      const model = trunc(String(s.model).replace(/^claude-/, ""), 18);
      const line =
        "  " + dot + " " + f.padRight(trunc(s.project, 18), 20) + f.padRight(model, 20) +
        f.padLeft(f.tokens(s.tokens), 9) + "   " + relTime(s.mtime || s.lastTs, now);
      out.push(s.live ? (useColor ? "\x1b[1m" + line + "\x1b[0m" : line) : line);
    }
    if (!sessions.length) out.push("  " + f.yellow("no sessions found"));
    return out;
  }

  function renderSavings(acc, ag, days, W, live) {
    const out = [];
    const main = (live.routing && live.routing.mainModel) || "claude-opus-4-8";
    const mainShort = main.replace(/^claude-/, "");
    const ron = !!(live.routing && live.routing.enabled);

    const lvl = (live.output && live.output.level) || "normal";
    const lo = findLevel(lvl);
    const est = lo ? lo.est : 0;
    const leanTokens = Math.round(acc.output * est);

    const totalTokens = acc.routingTokens + leanTokens + ag.tok;

    out.push("  " + f.bold("sip savings") + f.dim("  — what Sip's code saved you · last " + days + "d"));
    out.push("");
    out.push("  " + f.green(f.bold(f.padRight("total saved", 14) + f.padLeft(f.tokens(totalTokens) + " tok", 12))));
    const netUsage = acc.spentTokens - acc.cacheReadTokens;
    out.push("  " + f.dim(f.padRight("net usage", 14) + f.padLeft(f.tokens(netUsage) + " tok", 12) + "  actual, after Claude's caching"));
    out.push("");

    const tag = (measured) => measured ? f.dim("measured") : f.yellow("estimated");
    const lever = (label, tok, measured, note) =>
      "  " + f.padRight(label, 10) + f.padLeft(f.tokens(tok) + " tok", 12) + "  " + tag(measured) + f.dim(" · " + note);
    const rows = [
      { t: acc.routingTokens, line: lever("routing", acc.routingTokens, true, "cheaper-model work, billed vs " + mainShort) + (ron ? "" : f.dim(" (off)")) },
      { t: leanTokens, line: lever("lean", leanTokens, false, "minimal vs normal output (~" + Math.round(est * 100) + "%)") },
      { t: ag.tok, line: lever("sip cut", ag.tok, true, "lossless hook cleanup of tool output") }
    ];
    for (const r of rows.sort((a, b) => b.t - a.t)) out.push(r.line);
    out.push("");

    out.push("  " + f.bold("sip cut by lever") + f.dim("  (re-read levers stay idle — Claude Code already blocks re-reads)"));
    const acts = [...ag.byAction.keys()].sort((a, b) => ((ACTION_ORDER.indexOf(a) + 1 || 99) - (ACTION_ORDER.indexOf(b) + 1 || 99)));
    const max = Math.max(1, ...[...ag.byAction.values()].map((v) => v.tokens));
    for (const a of acts) {
      const v = ag.byAction.get(a);
      out.push("  " + f.padRight(a, 9) + f.padLeft(v.count + "×", 6) + f.padLeft(f.tokens(v.tokens) + " tok", 11) + "  " + f.cyan(bar(v.tokens, max, 12)) + f.dim("  " + (ACTION_LABEL[a] || "")));
    }
    if (!acts.length) out.push("  " + f.dim("nothing cut yet — hooks log here as you work"));
    out.push("");

    out.push("  " + f.bold("model routing") + "  " + (ron ? f.green("on") : f.dim("off")));
    out.push("  " + f.dim("coder ") + f.bold(mainShort) + f.dim("  · ") + ROLES.map((r) => r[0] + ":" + roleModel(live, r)).join(f.dim(" · ")));
    out.push("  " + f.dim("o routing on/off · e/p/v cycle explorer/planner/validator model · l lean level"));
    return out;
  }

  process.stdout.write("\x1b[?1049h\x1b[?25l");
  let timer = null;
  let lastView = { acc: null, sessions: [] };
  function cleanup() {
    if (timer) clearInterval(timer);
    try { process.stdin.setRawMode(false); } catch {}
    process.stdin.pause();
    process.stdout.write("\x1b[?25h\x1b[?1049l");
  }
  function quit() {
    cleanup();
    process.exit(0);
  }

  await refresh();
  lastView = render();

  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");

  function tick() {
    refresh().then(() => { lastView = render(); }).catch(() => {});
  }
  timer = setInterval(tick, REFRESH_MS);

  process.stdin.on("data", (key) => {
    const ti = state.tab;
    const rows = rowCount(lastView.acc || { byProject: new Map(), byModel: new Map() }, lastView.sessions || []);

    const k = key.toLowerCase();

    if (key === "\x03" || k === "q") return quit();

    if (key === "\t" || key === "\x1b[C") {
      if (!state.detail) { state.tab = (state.tab + 1) % TABS.length; }
    } else if (key === "\x1b[Z" || key === "\x1b[D") {
      if (!state.detail) { state.tab = (state.tab - 1 + TABS.length) % TABS.length; }
    } else if (key === "\x1b[A" || k === "k") {
      if (!state.detail && (ti === 1 || ti === 2 || ti === 3)) state.sel[ti] = Math.max(0, state.sel[ti] - 1);
    } else if (key === "\x1b[B" || k === "j") {
      if (!state.detail && (ti === 1 || ti === 2 || ti === 3)) state.sel[ti] = Math.min(Math.max(0, rows - 1), state.sel[ti] + 1);
    } else if (key === "\r" || key === "\n") {
      if (!state.detail && ti === 1 && lastView.acc) {
        const list = [...lastView.acc.byProject.entries()].sort((a, b) => b[1].tokens - a[1].tokens);
        if (list[state.sel[1]]) state.detail = list[state.sel[1]][0];
      }
    } else if (key === "\x1b" || key === "\x7f" || key === "\b") {
      if (state.detail) state.detail = null;
    } else if (k === "d") {
      state.rangeIdx = (state.rangeIdx + 1) % RANGES.length;
    } else if (k === "l") {
      const keys = levelKeys();
      const cur = (loadConfig().output && loadConfig().output.level) || "normal";
      const next = keys[(keys.indexOf(cur) + 1) % keys.length];
      updateUserConfig((c) => { c.output = { ...(c.output || {}), level: next }; });
    } else if (k === "x") {
      const cur = !(loadConfig().dedupe && loadConfig().dedupe.enabled === false);
      updateUserConfig((c) => { c.dedupe = { ...(c.dedupe || {}), enabled: !cur }; });
    } else if (k === "f") {
      const cur = !(loadConfig().diffReads && loadConfig().diffReads.enabled === false);
      updateUserConfig((c) => { c.diffReads = { ...(c.diffReads || {}), enabled: !cur }; });
    } else if (k === "c") {
      const cur = !!(loadConfig().preToolCaps && loadConfig().preToolCaps.enabled);
      updateUserConfig((c) => { c.preToolCaps = { ...(c.preToolCaps || {}), enabled: !cur }; });
    } else if (k === "o") {
      const cur = !!(loadConfig().routing && loadConfig().routing.enabled);
      updateUserConfig((c) => { c.routing = { ...(c.routing || {}), enabled: !cur }; });
      const cfg2 = loadConfig();
      try { cfg2.routing.enabled ? installAgents(cfg2) : removeAgents(); } catch {}
    } else if (k === "e" || k === "p" || k === "v") {
      const role = { e: "explorer", p: "planner", v: "validator" }[k];
      const cur = roleModel(loadConfig(), role);
      const next = ROLE_MODELS[(ROLE_MODELS.indexOf(cur) + 1) % ROLE_MODELS.length];
      updateUserConfig((c) => { c.routing = c.routing || {}; c.routing.roles = { ...(c.routing.roles || {}), [role]: next }; });
      const cfg2 = loadConfig();
      if (cfg2.routing && cfg2.routing.enabled) { try { installAgents(cfg2); } catch {} }
    } else if (k === "r") {
      return tick();
    } else {
      return;
    }
    lastView = render();
  });

  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
}
