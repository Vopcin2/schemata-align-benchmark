export const DEFAULT_RATES = Object.freeze({
  input: 2.5,
  cache: 0.25,
  output: 10.0,
});

/**
 * Calculate estimated USD cost from token counts using USD-per-1M-token rates.
 *
 * @param {{ input_tokens: number, cache_read_tokens: number, output_tokens: number }} tokens
 * @param {{ input?: number, cache?: number, output?: number }} [rates]
 * @returns {number}
 */
export function calculateCostUsd(tokens, rates = DEFAULT_RATES) {
  const rateInput = rates?.input ?? DEFAULT_RATES.input;
  const rateCache = rates?.cache ?? DEFAULT_RATES.cache;
  const rateOutput = rates?.output ?? DEFAULT_RATES.output;

  return (
    tokens.input_tokens * rateInput
    + tokens.cache_read_tokens * rateCache
    + tokens.output_tokens * rateOutput
  ) / 1_000_000;
}
