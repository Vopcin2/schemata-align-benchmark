/**
 * Per-model USD pricing table (USD per 1,000,000 tokens).
 */
export const MODEL_PRICING = Object.freeze({
  'gemini-4-neon-high': Object.freeze({ input: 2.5, cacheRead: 0.25, output: 15.0 }),
  'gemini-2.5-pro': Object.freeze({ input: 1.25, cacheRead: 0.125, output: 10.0 }),
  'gemini-2.5-flash': Object.freeze({ input: 0.15, cacheRead: 0.0375, output: 0.6 }),
  'gemini-2.0-flash': Object.freeze({ input: 0.1, cacheRead: 0.025, output: 0.4 }),
  'claude-sonnet-4': Object.freeze({ input: 3.0, cacheRead: 0.3, output: 15.0 }),
  'gpt-4o': Object.freeze({ input: 2.5, cacheRead: 1.25, output: 10.0 })
});

export const DEFAULT_MODEL_PRICING = Object.freeze({
  input: 1.0,
  cacheRead: 0.1,
  output: 4.0
});

const TOKENS_PER_MILLION = 1_000_000;

export function roundUsd(value) {
  return Math.round((Number(value) || 0) * 1_000_000) / 1_000_000;
}

export function getModelPricing(modelName) {
  if (!modelName || typeof modelName !== 'string') {
    return { ...DEFAULT_MODEL_PRICING, matchedModel: 'default' };
  }
  const normalized = modelName.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MODEL_PRICING, normalized)) {
    return { ...MODEL_PRICING[normalized], matchedModel: normalized };
  }
  // Prefix match (e.g., gemini-2.5-pro-preview -> gemini-2.5-pro)
  const keys = Object.keys(MODEL_PRICING).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (normalized.startsWith(key)) {
      return { ...MODEL_PRICING[key], matchedModel: key };
    }
  }
  return { ...DEFAULT_MODEL_PRICING, matchedModel: 'default' };
}

export function estimateTokenCost({
  model,
  input_tokens = 0,
  cache_read_tokens = 0,
  output_tokens = 0
} = {}) {
  const rates = getModelPricing(model);
  const inputCost = (Math.max(0, Number(input_tokens) || 0) / TOKENS_PER_MILLION) * rates.input;
  const cacheCost = (Math.max(0, Number(cache_read_tokens) || 0) / TOKENS_PER_MILLION) * rates.cacheRead;
  const outputCost = (Math.max(0, Number(output_tokens) || 0) / TOKENS_PER_MILLION) * rates.output;
  return roundUsd(inputCost + cacheCost + outputCost);
}

export function getPricingTable() {
  const table = {};
  for (const [model, rates] of Object.entries(MODEL_PRICING)) {
    table[model] = { ...rates };
  }
  table.default = { ...DEFAULT_MODEL_PRICING };
  return table;
}
