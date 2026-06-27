#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config.mjs";
import { compress } from "../src/compress.mjs";
import { recordSaving } from "../src/ledger.mjs";
import { unifiedDiff } from "../src/diff.mjs";
import {
  readState,
  writeState,
  getContent,
  setContent,
  signature,
  sweep,
  sessionIdOf,
  sha1
} from "../src/sessionstore.mjs";

const READ_FIELDS = ["content", "text", "result", "stdout", "output"];
const WRITE_TOOLS = ["Edit", "Write", "MultiEdit"];

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

function primaryField(resp, fields) {
  if (typeof resp === "string") return { kind: "string", text: resp };
  if (resp && typeof resp === "object") {
    for (const f of fields) {
      if (typeof resp[f] === "string" && resp[f].length) return { kind: "field", field: f, text: resp[f] };
    }
    if (resp.file && typeof resp.file.content === "string") return { kind: "file", text: resp.file.content };
  }
  return null;
}

function withText(resp, pf, newText) {
  if (pf.kind === "string") return newText;
  if (pf.kind === "file") return { ...resp, file: { ...resp.file, content: newText } };
  return { ...resp, [pf.field]: newText };
}

function emit(out) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: out } }));
}

function projectOf(payload) {
  const cwd = payload.cwd || (payload.workspace && payload.workspace.current_dir);
  return cwd ? path.basename(cwd) : undefined;
}

function record(config, payload, entry) {
  const rate = config.estimateInputRate || 3;
  const tokensSaved = Math.max(0, Math.round((entry.bytesBefore - entry.bytesAfter) / 4));
  recordSaving({
    ts: new Date().toISOString(),
    project: projectOf(payload),
    tokensSaved,
    dollarsSaved: (tokensSaved * rate) / 1e6,
    ...entry
  });
}

function handleRead(payload, config) {
  const input = payload.tool_input || {};
  const file = input.file_path;
  if (typeof file !== "string" || !file) return false;
  if (input.offset != null || input.limit != null) return false;

  const resp = payload.tool_response;
  const pf = primaryField(resp, READ_FIELDS);
  const id = sessionIdOf(payload);
  const state = readState(id);
  const prevSeen = state.files[file] && state.files[file].seen;
  const prevContent = getContent(id, file);
  const cur = signature(file);

  const markSeen = () => {
    state.files[file] = { sig: cur ? cur.sig : state.files[file] && state.files[file].sig, seen: true, ts: Date.now(), viaWrite: false };
    writeState(id, state);
  };

  if (!pf) {
    markSeen();
    return false;
  }
  const text = pf.text;

  const dcfg = config.diffReads || {};
  let replaced = null;
  let action = null;
  if (dcfg.enabled !== false && prevContent != null && prevSeen && text.length <= (dcfg.maxBytes || 400000)) {
    if (prevContent === text) {
      replaced =
        "[sip] " + path.basename(file) + " is byte-for-byte identical to the copy you already read this session — not re-sending it. Reuse the earlier read.";
      action = "readdup";
    } else {
      const d = unifiedDiff(prevContent, text, dcfg.context != null ? dcfg.context : 2);
      if (d) {
        const body =
          "[sip] " + path.basename(file) + " changed since your earlier read — sending only the diff below; every other line is identical to that read.\n\n" + d;
        const minShrink = dcfg.minShrink != null ? dcfg.minShrink : 0.25;
        if (body.length <= text.length * (1 - minShrink)) {
          replaced = body;
          action = "diff";
        }
      }
    }
  }

  setContent(id, file, text);
  markSeen();

  if (replaced != null) {
    record(config, payload, { tool: payload.tool_name, action, path: file, bytesBefore: text.length, bytesAfter: replaced.length });
    emit(withText(resp, pf, replaced));
    return true;
  }
  return false;
}

function handleWrite(payload) {
  const input = payload.tool_input || {};
  const file = input.file_path;
  if (typeof file !== "string" || !file) return;
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  const id = sessionIdOf(payload);
  const state = readState(id);
  const prev = state.files[file];
  const cur = signature(file);
  setContent(id, file, text);
  state.files[file] = { sig: cur ? cur.sig : prev && prev.sig, seen: prev ? prev.seen : false, ts: Date.now(), viaWrite: true };
  writeState(id, state);
  sweep();
}

function handleCompress(payload, config) {
  const comp = config.compression || {};
  const fields = comp.fields || READ_FIELDS;
  const resp = payload.tool_response;

  let out;
  let before = 0;
  let after = 0;
  if (typeof resp === "string") {
    const r = compress(resp, comp);
    out = r.text;
    before = r.before;
    after = r.after;
  } else if (resp && typeof resp === "object") {
    out = { ...resp };
    for (const f of fields) {
      if (typeof resp[f] !== "string" || resp[f].length === 0) continue;
      const r = compress(resp[f], comp);
      out[f] = r.text;
      before += r.before;
      after += r.after;
    }
  } else {
    return false;
  }

  let action = "compress";

  const od = config.outputDedupe || {};
  if (od.enabled !== false && (od.tools || ["Bash", "Grep", "WebFetch"]).includes(payload.tool_name)) {
    const pf = primaryField(out, fields);
    const minBytes = od.minBytes || 500;
    if (pf && pf.text.length >= minBytes) {
      const id = sessionIdOf(payload);
      const state = readState(id);
      const h = sha1(pf.text);
      if (state.outputs[h]) {
        const pointer = "[sip] identical to an earlier " + payload.tool_name + " output this session — not re-sent.";
        after = after - pf.text.length + pointer.length;
        out = withText(out, pf, pointer);
        action = "outdup";
      } else {
        state.outputs[h] = Date.now();
        writeState(id, state);
      }
    }
  }

  if (after >= before) return false;
  record(config, payload, { tool: payload.tool_name, action, bytesBefore: before, bytesAfter: after });
  emit(out);
  return true;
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
  const tool = payload.tool_name;

  if (tool === "Read") {
    handleRead(payload, config);
    return;
  }
  if (WRITE_TOOLS.includes(tool)) {
    handleWrite(payload);
    return;
  }
  const compTools = (config.compression && config.compression.tools) || ["Bash"];
  if (compTools.includes(tool)) {
    handleCompress(payload, config);
    return;
  }
}

main().catch(() => {});
