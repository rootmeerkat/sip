const TABLE = {
  "claude-fable-5": { input: 10, output: 50 },
  "claude-mythos-5": { input: 10, output: 50 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-opus-4-5": { input: 5, output: 25 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 }
};

const TIERS = [
  { match: "fable", input: 10, output: 50 },
  { match: "mythos", input: 10, output: 50 },
  { match: "opus", input: 5, output: 25 },
  { match: "sonnet", input: 3, output: 15 },
  { match: "haiku", input: 1, output: 5 }
];

function normalize(model) {
  if (!model) return "";
  return String(model).toLowerCase();
}

export function rateFor(model, overrides = {}) {
  const key = normalize(model);
  for (const id of Object.keys(overrides)) {
    if (key.includes(id.toLowerCase())) {
      return { input: overrides[id].input, output: overrides[id].output, inferred: false, model };
    }
  }
  for (const id of Object.keys(TABLE)) {
    if (key.includes(id)) {
      return { input: TABLE[id].input, output: TABLE[id].output, inferred: false, model };
    }
  }
  for (const tier of TIERS) {
    if (key.includes(tier.match)) {
      return { input: tier.input, output: tier.output, inferred: true, model };
    }
  }
  return { input: 0, output: 0, inferred: true, model };
}

export function costOf(usage, rate, config) {
  const writeMult = config?.cacheWriteMultiplier ?? 1.25;
  const readMult = config?.cacheReadMultiplier ?? 0.1;
  const inputCost = (usage.input_tokens || 0) * rate.input;
  const writeCost = (usage.cache_creation_input_tokens || 0) * rate.input * writeMult;
  const readCost = (usage.cache_read_input_tokens || 0) * rate.input * readMult;
  const outputCost = (usage.output_tokens || 0) * rate.output;
  return (inputCost + writeCost + readCost + outputCost) / 1e6;
}

export function cacheSavings(usage, rate, config) {
  const readMult = config?.cacheReadMultiplier ?? 0.1;
  const reads = usage.cache_read_input_tokens || 0;
  const fullCost = (reads * rate.input) / 1e6;
  const paidCost = (reads * rate.input * readMult) / 1e6;
  return { tokens: reads, dollars: fullCost - paidCost };
}
