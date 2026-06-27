

const MAX_CELLS = 4_000_000;

function lcsMatrix(a, b) {
  const n = a.length;
  const m = b.length;

  const dp = new Int32Array((n + 1) * (m + 1));
  const w = m + 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + (j + 1)] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + (j + 1)]);
    }
  }
  return { dp, w };
}

function diffOps(a, b) {
  const { dp, w } = lcsMatrix(a, b);
  const ops = [];
  let i = 0;
  let j = 0;
  const n = a.length;
  const m = b.length;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "eq", line: a[i], i, j });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
      ops.push({ type: "del", line: a[i], i, j });
      i++;
    } else {
      ops.push({ type: "add", line: b[j], i, j });
      j++;
    }
  }
  while (i < n) ops.push({ type: "del", line: a[i], i: i++, j });
  while (j < m) ops.push({ type: "add", line: b[j], i, j: j++ });
  return ops;
}

export function unifiedDiff(oldText, newText, context = 2) {
  const a = String(oldText).split("\n");
  const b = String(newText).split("\n");
  if (a.length * b.length > MAX_CELLS) return null;

  const ops = diffOps(a, b);
  if (!ops.some((o) => o.type !== "eq")) return null;

  const keep = new Array(ops.length).fill(false);
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].type !== "eq") {
      for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c++) keep[c] = true;
    }
  }

  const out = [];
  let k = 0;
  while (k < ops.length) {
    if (!keep[k]) {
      k++;
      continue;
    }
    let end = k;
    while (end < ops.length && keep[end]) end++;
    const group = ops.slice(k, end);
    const aStart = group[0].i + 1;
    const bStart = group[0].j + 1;
    const aLen = group.filter((o) => o.type !== "add").length;
    const bLen = group.filter((o) => o.type !== "del").length;
    out.push("@@ -" + aStart + "," + aLen + " +" + bStart + "," + bLen + " @@");
    for (const o of group) {
      out.push((o.type === "eq" ? " " : o.type === "del" ? "-" : "+") + o.line);
    }
    k = end;
  }
  return out.join("\n");
}
