import { loadConfig, updateUserConfig } from "./config.mjs";
import { installAgents, removeAgents, ROLES, roleModel, agentPath } from "./agents.mjs";
import * as f from "./format.mjs";

const ALIASES = { haiku: "haiku", sonnet: "sonnet", opus: "opus" };
const ALL_ROLES = ["explorer", "planner", "validator", "coder"];

function show(config) {
  const on = !!(config.routing && config.routing.enabled);
  const main = (config.routing && config.routing.mainModel) || "claude-opus-4-8";
  const out = [];
  out.push("");
  out.push("  " + f.bold("SIP ROLES") + "  " + f.dim("·  cheap-model routing  ·  " + (on ? f.green("on") : f.dim("off"))));
  out.push("  " + f.dim("─".repeat(46)));
  out.push("  " + f.padRight("coder (main)", 16) + f.bold(main) + f.dim("  ← does the actual code synthesis"));
  for (const r of ROLES) {
    out.push("  " + f.padRight(r, 16) + roleModel(config, r) + f.dim(on ? "  → " + agentPath(r).replace(/.*[\\/]/, "") : ""));
  }
  out.push("");
  out.push("  " + f.cyan("sip roles on|off") + f.dim("           enable/disable delegation"));
  out.push("  " + f.cyan("sip roles <role> <model>") + f.dim("   e.g. sip roles planner opus"));
  out.push("  " + f.dim("roles: explorer planner validator · models: haiku sonnet opus (or a full id)"));
  out.push("");
  process.stdout.write(out.join("\n") + "\n");
}

export function runRoles(flags = {}, argv = []) {
  const sub = argv[1];
  let config = loadConfig();

  if (!sub) return show(config);

  if (sub === "on" || sub === "off") {
    const enabled = sub === "on";
    updateUserConfig((c) => { c.routing = { ...(c.routing || {}), enabled }; });
    config = loadConfig();
    if (enabled) {
      installAgents(config);
      process.stdout.write("\n  " + f.green("✓ routing on") + f.dim(" — agents written to ~/.claude/agents/. Restart Claude Code.") + "\n");
    } else {
      removeAgents();
      process.stdout.write("\n  " + f.green("✓ routing off") + f.dim(" — sip agents removed.") + "\n");
    }
    return show(loadConfig());
  }

  if (ALL_ROLES.includes(sub)) {
    const model = argv[2] && (ALIASES[argv[2]] || argv[2]);
    if (!model) {
      process.stderr.write("sip: usage: sip roles " + sub + " <model>\n");
      process.exit(1);
    }
    updateUserConfig((c) => {
      c.routing = c.routing || {};
      if (sub === "coder") {
        c.routing.mainModel = model.includes("-") ? model : "claude-" + model + (model === "opus" ? "-4-8" : model === "sonnet" ? "-4-6" : "-4-5");
      } else {
        c.routing.roles = { ...(c.routing.roles || {}), [sub]: model };
      }
    });
    config = loadConfig();
    if (config.routing.enabled && sub !== "coder") installAgents(config);
    return show(config);
  }

  process.stderr.write("sip: unknown roles command '" + sub + "'. Try: sip roles | on | off | <role> <model>\n");
  process.exit(1);
}
