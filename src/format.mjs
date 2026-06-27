const useColor = process.env.NO_COLOR === undefined && process.stdout.isTTY;

function paint(code, text) {
  if (!useColor) return text;
  return `\x1b[${code}m${text}\x1b[0m`;
}

export const dim = (t) => paint("2", t);
export const bold = (t) => paint("1", t);
export const green = (t) => paint("32", t);
export const cyan = (t) => paint("36", t);
export const yellow = (t) => paint("33", t);

export function tokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return String(Math.round(v));
}

export function money(n) {
  const v = Number(n) || 0;
  return "$" + v.toFixed(2);
}

export function pct(n) {
  return (Number(n) || 0).toFixed(0) + "%";
}

export function padRight(text, width) {
  const s = String(text);
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

export function padLeft(text, width) {
  const s = String(text);
  return s.length >= width ? s : " ".repeat(width - s.length) + s;
}

export function rule(width = 40) {
  return "─".repeat(width);
}
