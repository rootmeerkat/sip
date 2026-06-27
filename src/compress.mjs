const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const CSI_RE = new RegExp(ESC + "\\[[0-9;?]*[ -/]*[@-~]", "g");
const OSC_RE = new RegExp(ESC + "\\][^" + BEL + "]*" + BEL, "g");

function stripAnsi(s) {
  return s.replace(CSI_RE, "").replace(OSC_RE, "");
}

export function compress(text, opts = {}) {
  if (typeof text !== "string") return { text, before: 0, after: 0 };
  const before = text.length;
  let s = text;

  if (opts.stripAnsi) s = stripAnsi(s);
  if (opts.trimTrailingWhitespace) s = s.replace(/[ \t]+(\r?\n)/g, "$1").replace(/[ \t]+$/, "");
  if (opts.collapseBlankLines) s = s.replace(/(\r?\n){3,}/g, "\n\n");

  const cap = opts.hugeOutputBytes || 120000;
  if (opts.capHugeOutput && s.length > cap) {
    const head = s.slice(0, opts.headKeepBytes || 60000);
    const tail = s.slice(-(opts.tailKeepBytes || 20000));
    const removed = s.length - head.length - tail.length;
    const marker =
      "\n\n...[sip] trimmed " +
      removed.toLocaleString("en-US") +
      " bytes (~" +
      Math.round(removed / 4).toLocaleString("en-US") +
      " tokens); showing head + tail...\n\n";
    s = head + marker + tail;
  }

  return { text: s, before, after: s.length };
}
