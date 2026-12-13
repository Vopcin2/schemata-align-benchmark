export const DEFAULT_RATES = Object.freeze({
  input: 2.5,
  cache: 0.25,
  output: 10.0,
});

/**
 * Compute USD cost from token counts and USD-per-1M-token rates.
 *
 * @param {{
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number
 * }} tokens
 * @param {{ input?: number, cache?: number, output?: number }} [rates]
 * @returns {number}
 */
export function calculateCostUsd(
  { input_tokens, cache_read_tokens, output_tokens },
  rates = DEFAULT_RATES,
) {
  const rateInput = rates.input ?? DEFAULT_RATES.input;
  const rateCache = rates.cache ?? DEFAULT_RATES.cache;
  const rateOutput = rates.output ?? DEFAULT_RATES.output;

  return (
    (input_tokens * rateInput +
      cache_read_tokens * rateCache +
      output_tokens * rateOutput) /
    1_000_000
  );
}

/**
 * Aggregate token counts and turn counts per model name.
 *
 * @param {Array<{
 *   model: string,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number
 * }>} turns
 * @returns {Record<string, {
 *   turns: number,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number,
 *   total_tokens: number
 * }>}
 */
export function aggregateByModel(turns) {
  const byModel = {};

  for (const turn of turns) {
    const modelKey = turn.model || 'unknown';
    let entry = byModel[modelKey];
    if (!entry) {
      entry = {
        turns: 0,
        input_tokens: 0,
        cache_read_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
      };
      byModel[modelKey] = entry;
    }

    entry.turns += 1;
    entry.input_tokens += turn.input_tokens;
    entry.cache_read_tokens += turn.cache_read_tokens;
    entry.output_tokens += turn.output_tokens;
    entry.total_tokens =
      entry.input_tokens + entry.cache_read_tokens + entry.output_tokens;
  }

  return byModel;
}

/**
 * Summarize parsed PLANNER_RESPONSE turns into the CLI metrics contract.
 *
 * @param {{
 *   id: string,
 *   turns: Array<{
 *     model: string,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     created_at: string | null,
 *     tool_calls: Array<unknown>
 *   }>,
 *   skippedLines: number
 * }} input
 * @param {{
 *   byModel?: boolean,
 *   cost?: boolean,
 *   rates?: { input?: number, cache?: number, output?: number }
 * }} [options]
 * @returns {{
 *   id: string,
 *   turns: number,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number,
 *   total_tokens: number,
 *   cache_hit_ratio: number,
 *   models: string[],
 *   skipped_lines: number,
 *   duration_sec: number,
 *   by_model?: Record<string, {
 *     turns: number,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     total_tokens: number
 *   }>,
 *   cost_usd?: number
 * }}
 */
export function summarizeTranscript({ id, turns, skippedLines }, options = {}) {
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  const modelSet = new Set();

  let minTimestampMs = Infinity;
  let maxTimestampMs = -Infinity;
  let validTimestampCount = 0;

  for (const turn of turns) {
    inputTokens += turn.input_tokens;
    cacheReadTokens += turn.cache_read_tokens;
    outputTokens += turn.output_tokens;

    if (turn.model) {
      modelSet.add(turn.model);
    }

    if (turn.created_at) {
      const ts = Date.parse(turn.created_at);
      if (Number.isFinite(ts)) {
        validTimestampCount += 1;
        if (ts < minTimestampMs) {
          minTimestampMs = ts;
        }
        if (ts > maxTimestampMs) {
          maxTimestampMs = ts;
        }
      }
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const cacheDenominator = inputTokens + cacheReadTokens;
  const cacheHitRatio = cacheDenominator > 0 ? cacheReadTokens / cacheDenominator : 0;
  const durationSec =
    validTimestampCount >= 2 ? (maxTimestampMs - minTimestampMs) / 1000 : 0;

  const summary = {
    id,
    turns: turns.length,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: cacheHitRatio,
    models: Array.from(modelSet),
    skipped_lines: skippedLines,
    duration_sec: durationSec,
  };

  if (options.byModel) {
    summary.by_model = aggregateByModel(turns);
  }

  if (options.cost) {
    summary.cost_usd = calculateCostUsd(summary, options.rates);
  }

  return summary;
}

/**
 * Sort session summaries descending by total_tokens and compute aggregate totals.
 *
 * @param {Array<ReturnType<typeof summarizeTranscript>>} sessionSummaries
 * @param {{
 *   byModel?: boolean,
 *   cost?: boolean,
 *   rates?: { input?: number, cache?: number, output?: number }
 * }} [options]
 * @returns {{
 *   sessions: Array<ReturnType<typeof summarizeTranscript>>,
 *   totals: {
 *     sessions: number,
 *     turns: number,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     total_tokens: number,
 *     cache_hit_ratio: number,
 *     models: string[],
 *     skipped_lines: number,
 *     duration_sec: number,
 *     by_model?: Record<string, {
 *       turns: number,
 *       input_tokens: number,
 *       cache_read_tokens: number,
 *       output_tokens: number,
 *       total_tokens: number
 *     }>,
 *     cost_usd?: number
 *   }
 * }}
 */
export function summarizeDirectory(sessionSummaries, options = {}) {
  const sortedSessions = [...sessionSummaries].sort(
    (a, b) => b.total_tokens - a.total_tokens || a.id.localeCompare(b.id),
  );

  let turns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let skippedLines = 0;
  let durationSec = 0;
  const modelSet = new Set();
  const byModel = {};

  for (const session of sortedSessions) {
    turns += session.turns;
    inputTokens += session.input_tokens;
    cacheReadTokens += session.cache_read_tokens;
    outputTokens += session.output_tokens;
    skippedLines += session.skipped_lines;
    durationSec += session.duration_sec;

    for (const model of session.models) {
      modelSet.add(model);
    }

    if (options.byModel && session.by_model) {
      for (const [modelName, stats] of Object.entries(session.by_model)) {
        let entry = byModel[modelName];
        if (!entry) {
          entry = {
            turns: 0,
            input_tokens: 0,
            cache_read_tokens: 0,
            output_tokens: 0,
            total_tokens: 0,
          };
          byModel[modelName] = entry;
        }

        entry.turns += stats.turns;
        entry.input_tokens += stats.input_tokens;
        entry.cache_read_tokens += stats.cache_read_tokens;
        entry.output_tokens += stats.output_tokens;
        entry.total_tokens =
          entry.input_tokens + entry.cache_read_tokens + entry.output_tokens;
      }
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const cacheDenominator = inputTokens + cacheReadTokens;
  const cacheHitRatio = cacheDenominator > 0 ? cacheReadTokens / cacheDenominator : 0;

  const totals = {
    sessions: sortedSessions.length,
    turns,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: cacheHitRatio,
    models: Array.from(modelSet),
    skipped_lines: skippedLines,
    duration_sec: durationSec,
  };

  if (options.byModel) {
    totals.by_model = byModel;
  }

  if (options.cost) {
    totals.cost_usd = calculateCostUsd(totals, options.rates);
  }

  return {
    sessions: sortedSessions,
    totals,
  };
}
