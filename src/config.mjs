import fs from "node:fs";
import { sipConfigFile, defaultConfigFile } from "./paths.mjs";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function deepMerge(base, over) {
  if (over === null || over === undefined) return base;
  if (Array.isArray(base) || Array.isArray(over)) return over;
  if (typeof base !== "object" || typeof over !== "object") return over;
  const out = { ...base };
  for (const key of Object.keys(over)) {
    out[key] = key in base ? deepMerge(base[key], over[key]) : over[key];
  }
  return out;
}

export function loadConfig() {
  const defaults = readJson(defaultConfigFile) || {};
  const user = readJson(sipConfigFile) || {};
  return deepMerge(defaults, user);
}

export function updateUserConfig(mutate) {
  let user = readJson(sipConfigFile) || {};
  mutate(user);
  fs.mkdirSync(sipConfigFile.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
  fs.writeFileSync(sipConfigFile, JSON.stringify(user, null, 2) + "\n");
  return user;
}
