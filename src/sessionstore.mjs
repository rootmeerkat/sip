import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sipDir } from "./paths.mjs";

const sessionsDir = path.join(sipDir, "sessions");
const MAX_AGE_MS = 2 * 86400000;

export function sha1(s) {
  return crypto.createHash("sha1").update(String(s)).digest("hex");
}

function safeId(id) {
  return String(id || "default").replace(/[^A-Za-z0-9_-]/g, "_");
}

function stateFile(id) {
  return path.join(sessionsDir, safeId(id) + ".json");
}

function contentDir(id) {
  return path.join(sessionsDir, safeId(id) + ".d");
}

function contentFile(id, file) {
  return path.join(contentDir(id), sha1(file) + ".txt");
}

export function readState(id) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(id), "utf8"));
    s.files = s.files || {};
    s.outputs = s.outputs || {};
    return s;
  } catch {
    return { files: {}, outputs: {} };
  }
}

export function writeState(id, state) {
  try {
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.writeFileSync(stateFile(id), JSON.stringify(state));
  } catch {
    void 0;
  }
}

export function getContent(id, file) {
  try {
    return fs.readFileSync(contentFile(id, file), "utf8");
  } catch {
    return null;
  }
}

export function setContent(id, file, text) {
  try {
    fs.mkdirSync(contentDir(id), { recursive: true });
    fs.writeFileSync(contentFile(id, file), String(text));
  } catch {
    void 0;
  }
}

export function signature(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    return { size: st.size, sig: st.size + "@" + Math.round(st.mtimeMs) };
  } catch {
    return null;
  }
}

export function sweep() {
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(sessionsDir)) {
      const p = path.join(sessionsDir, name);
      try {
        if (now - fs.statSync(p).mtimeMs > MAX_AGE_MS) {
          fs.rmSync(p, { recursive: true, force: true });
        }
      } catch {
        void 0;
      }
    }
  } catch {
    void 0;
  }
}

export function sessionIdOf(payload) {
  return payload.session_id || payload.sessionId || "default";
}
