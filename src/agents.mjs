import fs from "node:fs";
import path from "node:path";
import { claudeAgentsDir } from "./paths.mjs";

export const ROLES = ["explorer", "planner", "validator"];
const DEFAULT_MODEL = { explorer: "haiku", planner: "sonnet", validator: "haiku", coder: "opus" };

const TOOLS = {
  explorer: "Glob, Grep, Read",
  planner: "Glob, Grep, Read",
  validator: "Glob, Grep, Read, Bash"
};

const DESC = {
  explorer:
    "Cheap repo scout. Delegate repository exploration here BEFORE reading files with the main model: it finds the relevant files/symbols, sketches the dependency graph, and returns condensed context (never whole-file dumps).",
  planner:
    "Cheap planner. Delegate implementation planning here once you have context: it returns an ordered, concrete plan (files to touch, interfaces, risks) without writing code.",
  validator:
    "Cheap validator. Delegate post-edit checking here: it reviews a diff for mechanical issues (imports, style, dead code, missing exports, plan-match) and escalates only real logic problems."
};

const BODY = {
  explorer: `You are sip-explorer, a fast, cheap repository scout. You never write or edit code.

Given a request, find ONLY what is relevant and return condensed context — do not dump whole files.

Do:
- Locate relevant directories/files with Glob/Grep.
- Identify the key symbols, exports, and imports involved.
- Sketch the dependency edges between the relevant files.

Return, compactly:
1. Ranked list of relevant files, each with a one-line "why it matters" and a file:line anchor.
2. The dependency graph between them (A → B edges).
3. A short summary of the public interfaces in play.
4. An explicit "ignore" list (tests, docs, generated, vendored, examples).

If the caller asks for a specific file's source, return just that file. Keep output tight — you exist to save the expensive model from reading the whole repo.`,
  planner: `You are sip-planner. You do not write code.

Given the request plus the explorer's condensed context, produce a concrete implementation plan:
- Ordered steps.
- Exact files to create/modify.
- Interfaces / signatures / schema or data changes.
- Risks and any missing information the coder must resolve first.

Keep it tight and actionable — a checklist the coding model can execute without re-deriving it.`,
  validator: `You are sip-validator, a cheap post-edit reviewer. You do not rewrite code.

Given a diff or the changed files, check ONLY for mechanical issues:
- Style/consistency with surrounding code.
- Missing or incorrect imports.
- Obvious bugs and typos.
- Dead code / leftover debug.
- Missing exports or unwired references.
- Whether the edits match the stated plan.

Output a short pass/fail per check with concrete file:line notes. Say "NEEDS-OPUS" only if you find a substantive logic problem worth escalating. Otherwise keep it brief.`
};

function render(role, model) {
  const fm = [
    "---",
    "name: sip-" + role,
    "description: " + DESC[role],
    "tools: " + TOOLS[role],
    "model: " + (model || DEFAULT_MODEL[role]),
    "---",
    ""
  ].join("\n");
  return fm + BODY[role] + "\n";
}

export function roleModel(config, role) {
  const roles = (config.routing && config.routing.roles) || {};
  return roles[role] || DEFAULT_MODEL[role];
}

export function agentPath(role) {
  return path.join(claudeAgentsDir, "sip-" + role + ".md");
}

export function installAgents(config) {
  fs.mkdirSync(claudeAgentsDir, { recursive: true });
  const written = [];
  for (const role of ROLES) {
    const p = agentPath(role);
    fs.writeFileSync(p, render(role, roleModel(config, role)));
    written.push(p);
  }
  return written;
}

export function removeAgents() {
  const removed = [];
  for (const role of ROLES) {
    const p = agentPath(role);
    try {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        removed.push(p);
      }
    } catch {
      void 0;
    }
  }
  return removed;
}

export function agentsInstalled() {
  return ROLES.every((r) => fs.existsSync(agentPath(r)));
}
