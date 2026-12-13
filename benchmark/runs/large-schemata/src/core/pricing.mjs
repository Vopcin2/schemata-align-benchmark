/**
 * Per-model USD pricing table (USD per 1,000,000 tokens).
 */
export const MODEL_PRICING = Object.freeze({
  'gemini-4-neon-high': {
    inputPer1M: 2.5,
    cacheReadPer1M: 0.625,
    outputPer1M: 12.0,
  },
  'gemini-2.5-pro': {
    inputPer1M: 1.25,
    cacheReadPer1M: 0.3125,
    outputPer1M: 10.0,
  },
  'gemini-2.5-flash': {
    inputPer1M: 0.15,
    cacheReadPer1M: 0.0375,
    outputPer1M: 0.6,
  },
  default: {
    inputPer1M: 1.0,
    cacheReadPer1M: 0.25,
    outputPer1M: 4.0,
  },
});

export function roundUsd(value) {
  return Math.round((Number(value) || 0) * 1e6) / 1e6;
}

/**
 * Resolve pricing rates for a given model identifier.
 */
export function getModelPricing(modelName) {
  if (!modelName || typeof modelName !== 'string') {
    return MODEL_PRICING.default;
  }
  const normalized = modelName.trim().toLowerCase();
  if (MODEL_PRICING[normalized]) {
    return MODEL_PRICING[normalized];
  }
  if (normalized.includes('neon')) {
    return MODEL_PRICING['gemini-4-neon-high'];
  }
  if (normalized.includes('pro')) {
    return MODEL_PRICING['gemini-2.5-pro'];
  }
  if (normalized.includes('flash')) {
    return MODEL_PRICING['gemini-2.5-flash'];
  }
  return MODEL_PRICING.default;
}

/**
 * Estimate USD cost breakdown for a single parsed step.
 */
export function estimateStepCost(step) {
  const inputTokens = Number(step?.inputTokens) || 0;
  const cacheReadTokens = Number(step?.cacheReadTokens) || 0;
  const outputTokens = Number(step?.outputTokens) || 0;
  if (inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) {
    return {
      inputCostUsd: 0,
      cacheReadCostUsd: 0,
      outputCostUsd: 0,
      totalCostUsd: 0,
      cacheSavingsUsd: 0,
    };
  }
  const rates = getModelPricing(step?.model);
  const inputCostUsd = (inputTokens / 1_000_000) * rates.inputPer1M;
  const cacheReadCostUsd = (cacheReadTokens / 1_000_000) * rates.cacheReadPer1M;
  const outputCostUsd = (outputTokens / 1_000_000) * rates.outputPer1M;
  const totalCostUsd = inputCostUsd + cacheReadCostUsd + outputCostUsd;
  const cacheSavingsUsd = (cacheReadTokens / 1_000_000) * Math.max(0, rates.inputPer1M - rates.cacheReadPer1M);

  return {
    inputCostUsd: roundUsd(inputCostUsd),
    cacheReadCostUsd: roundUsd(cacheReadCostUsd),
    outputCostUsd: roundUsd(outputCostUsd),
    totalCostUsd: roundUsd(totalCostUsd),
    cacheSavingsUsd: roundUsd(cacheSavingsUsd),
  };
}

/**
 * Aggregate USD cost across all steps of a session.
 */
export function estimateSessionCost(steps) {
  let inputCostUsd = 0;
  let cacheReadCostUsd = 0;
  let outputCostUsd = 0;
  let totalCostUsd = 0;
  let cacheSavingsUsd = 0;

  for (const step of steps) {
    const cost = step.cost || estimateStepCost(step);
    inputCostUsd += cost.inputCostUsd;
    cacheReadCostUsd += cost.cacheReadCostUsd;
    outputCostUsd += cost.outputCostUsd;
    totalCostUsd += cost.totalCostUsd;
    cacheSavingsUsd += cost.cacheSavingsUsd;
  }

  return {
    inputCostUsd: roundUsd(inputCostUsd),
    cacheReadCostUsd: roundUsd(cacheReadCostUsd),
    outputCostUsd: roundUsd(outputCostUsd),
    totalCostUsd: roundUsd(totalCostUsd),
    cacheSavingsUsd: roundUsd(cacheSavingsUsd),
  };
}
