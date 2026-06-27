export const LEVELS = [
  {
    key: "normal",
    est: 0,
    note: "full detail",
    directive: ""
  },
  {
    key: "brief",
    est: 0.2,
    note: "",
    directive:
      "Be concise. Lead with the answer or result. Skip preamble, do not restate the question, and only write a summary when explicitly asked."
  },
  {
    key: "terse",
    est: 0.4,
    note: "",
    directive:
      "Write tersely: short sentences and bullets, no pleasantries. Do not narrate what you are about to do — just do it. After a tool call, continue without commentary unless there is a result worth stating. No closing summary."
  },
  {
    key: "minimal",
    est: 0.55,
    note: "",
    directive:
      "Minimal output. Prefer fragments over full sentences. Answer in the fewest words that remain correct. No preamble, no recaps, no narration of tool use, no 'let me know if', no closing offers. Let code and command output stand on its own."
  },
  {
    key: "caveman",
    est: 0.7,
    note: "barely readable",
    directive:
      "Talk like a caveman: fewest words possible. Drop articles (a/an/the) and obvious pronouns. Telegraphic fragments only. No greetings, no summaries, no closing offers, no narration. Let code and command output speak for itself. Stay correct — just brutally short."
  }
];

export function findLevel(key) {
  return LEVELS.find((l) => l.key === String(key).toLowerCase());
}

export function levelKeys() {
  return LEVELS.map((l) => l.key);
}
