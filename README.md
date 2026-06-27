# Sip

A local token-saver and usage dashboard for Claude Code.

Sip runs entirely on your machine — no proxy, no gateway, nothing in front of your API traffic. It does two things:

1. **Saves tokens** — small Claude Code hooks trim verbose tool output *before* it enters the model's context, so you stop re-sending (and re-caching) noise every turn.
2. **Shows where tokens go** — a CLI + dashboard reads Claude Code's own session logs and reports your usage and what Sip actually saved, all in tokens.

---

## Install

You already have Node (Claude Code runs on it), so there's nothing to download.

```
npm install -g .
sip install
```

Then **restart Claude Code**.

- `npm install -g .` puts `sip` on your PATH.
- `sip install` wires the hooks into `~/.claude/settings.json` (backs it up first, merges in without touching your other settings).

Remove anytime with `sip uninstall` (strips only Sip's entries; your `~/.sip` config stays).

---

## Commands

```
sip dashboard       live terminal dashboard (alias: sip dash)
sip stats           usage + savings summary (last 30 days)
sip today           usage since midnight
sip projects        breakdown by project
sip models          breakdown by model
sip hotreads        files Sip stopped re-sending
sip audit           context that taxes every chat (CLAUDE.md, MCP, effort)
sip lean [level]    output verbosity: normal|brief|terse|minimal|caveman
sip roles [...]     cheap-model routing for explore/plan/validate
sip doctor          check install health
sip uninstall       remove from Claude Code
```

Flags: `--days N`, `--since YYYY-MM-DD`, `--project NAME`, `--json`.

---

## The dashboard

`sip dashboard` opens a full-screen view that refreshes every couple of seconds while Claude works.

- **Overview** — your usage, a tokens/day sparkline, top projects, and one `total saved` line.
- **Projects / Models** — usage ranked; `⏎` on a project drills into its detail.
- **Live** — recent sessions; a green `●` marks ones active in the last 90s.
- **Savings** — `total saved` plus the breakdown by lever, and the routing panel.

Keys: `Tab`/`→` switch view · `↑`/`↓` select · `⏎` open · `esc` back · `d` cycle range (7/30/90/365d) · `r` refresh · `q` quit. The settings strip at the bottom is live: `l` lean level, `x` dedupe, `f` diff reads, `c` read caps. On Savings: `o` toggles routing, `e`/`p`/`v` cycle the explorer/planner/validator model.

---

## What the savings mean

Sip only counts what its own code saves. Three levers:

- **routing** — work that ran on a cheaper model instead of your main one, valued at the token difference. Measured from the logs.
- **lean** — output trimmed by the verbosity level (estimated, since it's a nudge not a hard cap).
- **sip cut** — bytes the hooks losslessly stripped from tool output. Measured from Sip's ledger.

`net usage` is your actual token count after Claude's built-in caching (cache reads excluded). Caching itself is Claude's default, not Sip's doing, so it isn't counted as a saving.

---

## What the hooks do

Every hook is **fail-open**: on any error it emits nothing and Claude Code's original output passes through. A hook can never break your session.

- **Compression** (`Bash`/`WebFetch`/`Grep`) — strips ANSI codes, collapses blank lines, trims trailing whitespace, and caps enormous outputs to head+tail. Lossless.
- **Read dedupe** (`Read`) — if the model re-reads a file that's byte-for-byte unchanged this session, the contents are already in the transcript, so Sip denies the duplicate read and tells the model to reuse it.
- **Diff on change** (`Read`) — if a re-read file *changed*, Sip sends just a unified diff instead of the whole file (only when it's meaningfully smaller).
- **Output dedupe** (`Bash`/`Grep`/`WebFetch`) — an identical output seen twice in a session is replaced with a one-line pointer.
- **Sticky brevity** (`UserPromptSubmit`) — re-applies your `sip lean` level on every prompt so it doesn't fade after a turn.
- **Read caps** (`Read`, off by default) — `sip install --with-caps` clamps oversized single reads.

---

## `sip lean` — verbosity slider

```
normal    full detail
brief     ~20% shorter
terse     ~40%
minimal   ~55%
caveman   ~70%   barely readable
```

`sip lean terse` sets the level; it takes effect on your next prompt. Each level injects a brevity directive (the higher ones also cut narration and summaries). `sip lean normal` turns it off. It nudges output shorter — it doesn't truncate mid-thought, and the `%` are estimates.

---

## `sip roles` — cheap-model routing

Most agents run their strongest model for everything. Sip can push the cheap stages onto cheap models using Claude Code's own subagents. `sip roles on` writes three read-only scouts to `~/.claude/agents/`:

| Agent | Default | Job |
|---|---|---|
| `sip-explorer` | Haiku | find relevant files, return condensed context |
| `sip-planner` | Sonnet | turn context into an ordered plan |
| `sip-validator` | Haiku | review a diff for mechanical issues |

A prompt policy tells your main model to delegate explore → plan → validate and keep code synthesis for itself.

```
sip roles                 show current routing
sip roles on | off        enable/disable
sip roles planner opus    set a role's model (haiku|sonnet|opus or a full id)
sip roles coder sonnet    change the main coding model
```

It's a nudge plus available subagents, not a hard router — your main model still decides whether to delegate. Best on large repos; off by default.

---

## Config — `~/.sip/config.json`

`sip install` creates it as `{}`, meaning "use defaults." Set a key only to override one; everything else tracks the built-in defaults. Hooks re-read it on every run.

| Key | Default | Meaning |
|---|---|---|
| `output.level` | `"normal"` | `sip lean` level (set via `sip lean`). |
| `dedupe.enabled` | `true` | Deny re-reads of unchanged files. |
| `diffReads.enabled` | `true` | Send a diff for re-reads of changed files. |
| `diffReads.minShrink` | `0.25` | Only use the diff if it's this much smaller. |
| `outputDedupe.enabled` | `true` | Collapse repeated identical tool outputs. |
| `routing.enabled` | `false` | Delegate to cheap-model subagents. |
| `routing.mainModel` | `"claude-opus-4-8"` | The main coding model. |
| `routing.roles` | `{explorer, planner, validator, coder}` | Model per role. |
| `compression.tools` | `["Bash","WebFetch","Grep"]` | Which tools to compress (re-run `sip install` after changing). |
| `preToolCaps.enabled` | `false` | Clamp oversized reads. |

---

## How it reads usage

Claude Code writes one JSON object per message to `~/.claude/projects/<project>/**/*.jsonl`, each with a `usage` object (input, output, cache tokens) and the model id. Sip walks these, de-duplicates by message id, and aggregates. That's billed truth — no API key or network call needed.

---

## Limitations

- **Caching is Claude's win, not Sip's** — Sip excludes it from savings and only counts its own levers.
- **Hook token savings are byte-estimated** (bytes ÷ 4); usage from the logs is exact.
- **`sip lean` nudges, doesn't enforce** — the model still decides; `%` are heuristics.
- **Read dedupe is stat-based** — keys on size+mtime, only fires on whole-file re-reads, errs toward letting reads through.
- **Sip stores read file bodies** under `~/.sip/sessions/` to power diffing, swept after ~2 days idle.
- Sip does not proxy, route at the front door, or cache responses semantically — those are gateway features it intentionally omits.

---

MIT
