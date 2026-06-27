import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = os.homedir();

export const claudeDir = path.join(home, ".claude");
export const claudeProjectsDir = path.join(claudeDir, "projects");
export const claudeSettingsFile = path.join(claudeDir, "settings.json");
export const claudeAgentsDir = path.join(claudeDir, "agents");

export const sipDir = path.join(home, ".sip");
export const sipConfigFile = path.join(sipDir, "config.json");
export const sipLedgerFile = path.join(sipDir, "ledger.jsonl");
export const sipBackupDir = path.join(sipDir, "backups");

const here = path.dirname(fileURLToPath(import.meta.url));
export const packageRoot = path.resolve(here, "..");
export const hooksDir = path.join(packageRoot, "hooks");
export const defaultConfigFile = path.join(packageRoot, "config.default.json");

export function hookScript(name) {
  return path.join(hooksDir, name);
}
