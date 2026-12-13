export const MODEL_PRICING_PER_1M = Object.freeze({
  'gemini-4-neon-high': Object.freeze({
    inputPer1M: 2.5,
    cacheReadPer1M: 0.25,
    outputPer1M: 12.0,
  }),
  'gemini-2.5-pro': Object.freeze({
    inputPer1M: 1.25,
    cacheReadPer1M: 0.125,
    outputPer1M: 10.0,
  }),
  'gemini-2.5-flash': Object.freeze({
    inputPer1M: 0.15,
    cacheReadPer1M: 0.015,
    outputPer1M: 0.6,
  }),
  'gemini-2.5-flash-lite': Object.freeze({
    inputPer1M: 0.075,
    cacheReadPer1M: 0.0075,
    outputPer1M: 0.3,
  }),
  'claude-sonnet-4': Object.freeze({
    inputPer1M: 3.0,
    cacheReadPer1M: 0.3,
    outputPer1M: 15.0,
  }),
  'claude-3-7-sonnet': Object.freeze({
    inputPer1M: 3.0,
    cacheReadPer1M: 0.3,
    outputPer1M: 15.0,
  }),
});

export const DEFAULT_MODEL_PRICING = Object.freeze({
  inputPer1M: 1.0,
  cacheReadPer1M: 0.1,
  outputPer1M: 4.0,
});

export function roundUsd(value) {
  return Math.round((Number(value) || 0) * 1_000_000) / 1_000_000;
}

export function roundRate(value) {
  return Math.round((Number(value) || 0) * 10_000) / 10_000;
}

export function getModelPricing(model) {
  if (typeof model === 'string' && model.trim().length > 0) {
    const key = model.trim().toLowerCase();
    if (MODEL_PRICING_PER_1M[key]) {
      return {
        model: key,
        matched: true,
        ...MODEL_PRICING_PER_1M[key],
      };
    }
    for (const [knownModel, rates] of Object.entries(MODEL_PRICING_PER_1M)) {
      if (key.startsWith(knownModel) || knownModel.startsWith(key)) {
        return {
          model: knownModel,
          matched: true,
          ...rates,
        };
      }
    }
  }
  return {
    model: 'default',
    matched: false,
    ...DEFAULT_MODEL_PRICING,
  };
}

export function calculateTokenCost({
  model = null,
  inputTokens = 0,
  cacheReadTokens = 0,
  outputTokens = 0,
} = {}) {
  const rates = getModelPricing(model);
  const safeInput = Math.max(0, Number(inputTokens) || 0);
  const safeCache = Math.max(0, Number(cacheReadTokens) || 0);
  const safeOutput = Math.max(0, Number(outputTokens) || 0);

  const inputCostUsd = (safeInput / 1_000_000) * rates.inputPer1M;
  const cacheReadCostUsd = (safeCache / 1_000_000) * rates.cacheReadPer1M;
  const outputCostUsd = (safeOutput / 1_000_000) * rates.outputPer1M;
  const totalCostUsd = inputCostUsd + cacheReadCostUsd + outputCostUsd;
  const cacheSavingsUsd =
    (safeCache / 1_000_000) * Math.max(0, rates.inputPer1M - rates.cacheReadPer1M);

  return {
    pricingModel: rates.model,
    inputCostUsd: roundUsd(inputCostUsd),
    cacheReadCostUsd: roundUsd(cacheReadCostUsd),
    outputCostUsd: roundUsd(outputCostUsd),
    totalCostUsd: roundUsd(totalCostUsd),
    cacheSavingsUsd: roundUsd(cacheSavingsUsd),
  };
}
