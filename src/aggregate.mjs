import fs from "node:fs";
import { listSessionFiles, collectFile, dedupeById, total, dayOf } from "./logs.mjs";
import { rateFor, costOf, cacheSavings } from "./pricing.mjs";

export function makeLoader() {
  const cache = new Map();
  const mtimes = new Map();

  return async function load() {
    const files = listSessionFiles();
    const present = new Set(files);
    for (const f of [...cache.keys()]) if (!present.has(f)) cache.delete(f);
    for (const f of [...mtimes.keys()]) if (!present.has(f)) mtimes.delete(f);

    for (const file of files) {
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      mtimes.set(file, st.mtimeMs);
      const hit = cache.get(file);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) continue;
      let records = [];
      try {
        records = await collectFile(file);
      } catch {
        records = hit ? hit.records : [];
      }
      cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, records });
    }

    const all = [];
    for (const { records } of cache.values()) all.push(...records);
    return { records: dedupeById(all), mtimes };
  };
}

function bump(map, key, fn) {
  let cur = map.get(key);
  if (!cur) {
    cur = { tokens: 0, dollars: 0, output: 0, outputDollars: 0, cacheReadTokens: 0, cacheableTokens: 0, count: 0, lastTs: null, routingTokens: 0, routingDollars: 0 };
    map.set(key, cur);
  }
  fn(cur);
  return cur;
}

export function summarize(records, { cutoffMs = 0, project = null, config = {}, ledger = [] } = {}) {
  const acc = {
    spentTokens: 0,
    spentDollars: 0,
    output: 0,
    outputDollars: 0,
    cacheSavedTokens: 0,
    cacheSavedDollars: 0,
    cacheReadTokens: 0,
    cacheableTokens: 0,
    count: 0,
    byProject: new Map(),
    byModel: new Map(),
    byDay: new Map(),
    hookTokens: 0,
    hookDollars: 0,
    routingTokens: 0,
    routingDollars: 0,
    config
  };

  const mainModel = (config.routing && config.routing.mainModel) || "claude-opus-4-8";
  const mainRate = rateFor(mainModel, config.rates);

  for (const m of records) {
    if (project && m.project !== project) continue;
    if (cutoffMs && m.timestamp && new Date(m.timestamp).getTime() < cutoffMs) continue;

    const rate = rateFor(m.model, config.rates);
    const cost = costOf(m.usage, rate, config);
    const saved = cacheSavings(m.usage, rate, config);
    const tok = total(m.usage);
    const outDollars = (m.usage.output_tokens * rate.output) / 1e6;
    const cacheable = m.usage.cache_read_input_tokens + m.usage.cache_creation_input_tokens;
    const ts = m.timestamp ? new Date(m.timestamp).getTime() : 0;

    let msgRouteTok = 0;
    let msgRouteSaved = 0;
    if (rate.input < mainRate.input) {
      msgRouteTok = tok;
      msgRouteSaved = Math.max(0, costOf(m.usage, mainRate, config) - cost);
    }

    acc.spentTokens += tok;
    acc.spentDollars += cost;
    acc.output += m.usage.output_tokens;
    acc.outputDollars += outDollars;
    acc.cacheSavedTokens += saved.tokens;
    acc.cacheSavedDollars += saved.dollars;
    acc.cacheReadTokens += m.usage.cache_read_input_tokens;
    acc.cacheableTokens += cacheable;
    acc.routingTokens += msgRouteTok;
    acc.routingDollars += msgRouteSaved;
    acc.count++;

    const modelKey = rate.inferred ? m.model + " (rate est.)" : m.model;
    const apply = (cur) => {
      cur.tokens += tok;
      cur.dollars += cost;
      cur.output += m.usage.output_tokens;
      cur.outputDollars += outDollars;
      cur.cacheReadTokens += m.usage.cache_read_input_tokens;
      cur.cacheableTokens += cacheable;
      cur.routingTokens += msgRouteTok;
      cur.routingDollars += msgRouteSaved;
      cur.count++;
      if (ts && (!cur.lastTs || ts > cur.lastTs)) cur.lastTs = ts;
    };

    const proj = bump(acc.byProject, m.project, apply);
    proj.byModel = proj.byModel || new Map();
    proj.byDay = proj.byDay || new Map();
    bump(proj.byModel, modelKey, apply);
    bump(proj.byDay, dayOf(m.timestamp), apply);

    bump(acc.byModel, modelKey, apply);
    bump(acc.byDay, dayOf(m.timestamp), apply);
  }

  for (const entry of ledger) {
    if (cutoffMs && entry.ts && new Date(entry.ts).getTime() < cutoffMs) continue;
    acc.hookTokens += entry.tokensSaved || 0;
    acc.hookDollars += entry.dollarsSaved || 0;
  }

  return acc;
}

export function cacheHitRate(a) {
  if (!a.cacheableTokens) return 0;
  return (a.cacheReadTokens / a.cacheableTokens) * 100;
}

export function activeSessions(records, mtimes, windowMs = 90000, nowMs) {
  const bySession = new Map();
  for (const m of records) {
    const key = m.session || m.file;
    let s = bySession.get(key);
    if (!s) {
      s = { session: key, project: m.project, tokens: 0, output: 0, count: 0, lastTs: 0, model: m.model, file: m.file };
      bySession.set(key, s);
    }
    s.tokens += total(m.usage);
    s.output += m.usage.output_tokens;
    s.count++;
    const ts = m.timestamp ? new Date(m.timestamp).getTime() : 0;
    if (ts >= s.lastTs) {
      s.lastTs = ts;
      s.model = m.model;
      s.project = m.project;
    }
  }
  const now = nowMs || 0;
  const out = [...bySession.values()].map((s) => {
    const mt = mtimes.get(s.file) || 0;
    s.mtime = mt;
    s.live = now && mt && now - mt < windowMs;
    return s;
  });
  out.sort((a, b) => (b.mtime || b.lastTs) - (a.mtime || a.lastTs));
  return out;
}
