import path from "node:path";
import { readState, writeState, signature, sweep, sessionIdOf } from "./sessionstore.mjs";

export function evaluateRead(payload, config) {
  const cfg = config.dedupe || {};
  if (cfg.enabled === false) return null;

  const tools = cfg.tools || ["Read"];
  if (!tools.includes(payload.tool_name)) return null;

  const input = payload.tool_input || {};
  const file = input.file_path;
  if (typeof file !== "string" || !file) return null;
  if (input.offset != null || input.limit != null) return null;

  const cur = signature(file);
  if (!cur) return null;

  const id = sessionIdOf(payload);
  const state = readState(id);
  const prev = state.files[file];

  if (prev && prev.seen && prev.sig === cur.sig) {
    const tokensSaved = Math.round(cur.size / 4);
    const how = prev.viaWrite
      ? "you just wrote/edited it; its current contents are reconstructable from your earlier read + that change"
      : "it is unchanged since you read it and its contents are still in the context above";
    return {
      deny: true,
      bytes: cur.size,
      tokensSaved,
      reason:
        "[sip dedupe] " +
        path.basename(file) +
        " — " +
        how +
        ". Reuse them instead of re-reading. For a fresh copy read a line range, or disable dedupe in ~/.sip/config.json."
    };
  }

  state.files[file] = { sig: cur.sig, seen: prev ? prev.seen : false, ts: Date.now() };
  writeState(id, state);
  sweep();
  return null;
}
