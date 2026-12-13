import { calculateCostUsd } from './cost.mjs';

function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function addModelMetrics(byModelMap, modelName, turn) {
  const key = modelName || 'unknown';
  let bucket = byModelMap.get(key);
  if (!bucket) {
    bucket = {
      turns: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
    };
    byModelMap.set(key, bucket);
  }

  bucket.turns += turn.turns ?? 1;
  bucket.input_tokens += turn.input_tokens;
  bucket.cache_read_tokens += turn.cache_read_tokens;
  bucket.output_tokens += turn.output_tokens;
  bucket.total_tokens = bucket.input_tokens + bucket.cache_read_tokens + bucket.output_tokens;
}

/**
 * Aggregate parsed PLANNER_RESPONSE turns into the black-box summary metrics object.
 *
 * @param {{ id: string, turns: Array<{ model: string|null, input_tokens: number, cache_read_tokens: number, output_tokens: number, created_at: string|number|null, tool_calls: Array<unknown> }>, skipped_lines: number }} parsed
 * @param {{ byModel?: boolean, cost?: boolean, rates?: { input?: number, cache?: number, output?: number } }} [options]
 */
export function aggregateTranscript({ id, turns, skipped_lines }, options = {}) {
  const includeByModel = Boolean(options.byModel);
  const includeCost = Boolean(options.cost);

  let input_tokens = 0;
  let cache_read_tokens = 0;
  let output_tokens = 0;
  const modelsSet = new Set();
  const byModelMap = includeByModel ? new Map() : null;
  let minTs = null;
  let maxTs = null;

  for (const turn of turns) {
    input_tokens += turn.input_tokens;
    cache_read_tokens += turn.cache_read_tokens;
    output_tokens += turn.output_tokens;

    if (turn.model) {
      modelsSet.add(turn.model);
    }

    if (byModelMap) {
      addModelMetrics(byModelMap, turn.model, turn);
    }

    const ts = parseTimestampMs(turn.created_at);
    if (ts !== null) {
      if (minTs === null || ts < minTs) {
        minTs = ts;
      }
      if (maxTs === null || ts > maxTs) {
        maxTs = ts;
      }
    }
  }

  const total_tokens = input_tokens + cache_read_tokens + output_tokens;
  const cacheDenominator = input_tokens + cache_read_tokens;
  const cache_hit_ratio = cacheDenominator > 0 ? cache_read_tokens / cacheDenominator : 0;
  const duration_sec = minTs !== null && maxTs !== null && maxTs >= minTs
    ? (maxTs - minTs) / 1000
    : 0;

  const summary = {
    id,
    turns: turns.length,
    input_tokens,
    cache_read_tokens,
    output_tokens,
    total_tokens,
    cache_hit_ratio,
    models: [...modelsSet],
    skipped_lines,
    duration_sec,
  };

  if (byModelMap) {
    summary.by_model = Object.fromEntries(byModelMap.entries());
  }

  if (includeCost) {
    summary.cost_usd = calculateCostUsd(summary, options.rates);
  }

  return summary;
}

/**
 * Sort session summaries descending by total_tokens and compute aggregate totals.
 *
 * @param {Array<Record<string, any>>} sessionSummaries
 * @param {{ byModel?: boolean, cost?: boolean, rates?: { input?: number, cache?: number, output?: number } }} [options]
 * @returns {{ sessions: Array<Record<string, any>>, totals: Record<string, any> }}
 */
export function aggregateDirectory(sessionSummaries, options = {}) {
  const includeByModel = Boolean(options.byModel);
  const includeCost = Boolean(options.cost);

  const sessions = [...sessionSummaries].sort((a, b) => {
    if (b.total_tokens !== a.total_tokens) {
      return b.total_tokens - a.total_tokens;
    }
    return String(a.id).localeCompare(String(b.id));
  });

  let turns = 0;
  let input_tokens = 0;
  let cache_read_tokens = 0;
  let output_tokens = 0;
  let skipped_lines = 0;
  let duration_sec = 0;
  const modelsSet = new Set();
  const byModelMap = includeByModel ? new Map() : null;

  for (const session of sessions) {
    turns += session.turns;
    input_tokens += session.input_tokens;
    cache_read_tokens += session.cache_read_tokens;
    output_tokens += session.output_tokens;
    skipped_lines += session.skipped_lines;
    duration_sec += session.duration_sec;

    if (Array.isArray(session.models)) {
      for (const model of session.models) {
        modelsSet.add(model);
      }
    }

    if (byModelMap && session.by_model && typeof session.by_model === 'object') {
      for (const [modelName, stats] of Object.entries(session.by_model)) {
        addModelMetrics(byModelMap, modelName, stats);
      }
    }
  }

  const total_tokens = input_tokens + cache_read_tokens + output_tokens;
  const cacheDenominator = input_tokens + cache_read_tokens;
  const cache_hit_ratio = cacheDenominator > 0 ? cache_read_tokens / cacheDenominator : 0;

  const totals = {
    sessions: sessions.length,
    turns,
    input_tokens,
    cache_read_tokens,
    output_tokens,
    total_tokens,
    cache_hit_ratio,
    models: [...modelsSet],
    skipped_lines,
    duration_sec,
  };

  if (byModelMap) {
    totals.by_model = Object.fromEntries(byModelMap.entries());
  }

  if (includeCost) {
    totals.cost_usd = calculateCostUsd(totals, options.rates);
  }

  return { sessions, totals };
}
