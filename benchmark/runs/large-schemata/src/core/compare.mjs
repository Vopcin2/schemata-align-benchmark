import { roundUsd } from './pricing.mjs';

function roundRatio(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

function roundPct(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function computeCacheHitRatio(cacheReadTokens, inputTokens) {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) return 0;
  return roundRatio(cacheReadTokens / denom);
}

function computeMetricDelta(baseVal, targetVal, roundDiffFn = (v) => v) {
  const a = Number(baseVal) || 0;
  const b = Number(targetVal) || 0;
  const diff = roundDiffFn(b - a);
  let pct_change;
  if (a === 0) {
    pct_change = b === 0 ? 0 : null;
  } else {
    pct_change = roundPct(((b - a) / a) * 100);
  }
  return { diff, pct_change };
}

/**
 * Aggregate session telemetry for a single comparison group.
 */
function aggregateGroup(groupSpec, index, sessionMap) {
  if (!groupSpec || typeof groupSpec !== 'object') {
    throw Object.assign(new Error(`Group at index ${index} must be an object`), { statusCode: 400 });
  }
  if (!Array.isArray(groupSpec.sessionIds)) {
    throw Object.assign(new Error(`Group at index ${index} must include a sessionIds array`), {
      statusCode: 400,
    });
  }

  const name =
    typeof groupSpec.name === 'string' && groupSpec.name.trim()
      ? groupSpec.name.trim()
      : `Group ${index + 1}`;
  const sessionIds = Array.from(new Set(groupSpec.sessionIds.map((id) => String(id))));

  let sessions_count = 0;
  let turns = 0;
  let input_tokens = 0;
  let cache_read_tokens = 0;
  let output_tokens = 0;
  let total_tokens = 0;
  let cost_usd = 0;

  for (const id of sessionIds) {
    const session = sessionMap.get(id);
    if (!session) continue;
    sessions_count += 1;
    turns += Number(session.turnCount) || 0;
    input_tokens += Number(session.inputTokens) || 0;
    cache_read_tokens += Number(session.cacheReadTokens) || 0;
    output_tokens += Number(session.outputTokens) || 0;
    total_tokens += Number(session.totalTokens) || 0;
    cost_usd += Number(session.totalCostUsd) || 0;
  }

  return {
    name,
    sessionIds,
    sessions_count,
    turns,
    input_tokens,
    cache_read_tokens,
    output_tokens,
    total_tokens,
    cost_usd: roundUsd(cost_usd),
    cache_hit_ratio: computeCacheHitRatio(cache_read_tokens, input_tokens),
  };
}

/**
 * Compare two or more session groups and compute group[1] vs group[0] deltas.
 */
export function compareSessionGroups(allSessions, groupSpecs) {
  if (!Array.isArray(groupSpecs) || groupSpecs.length < 2) {
    throw Object.assign(new Error('At least 2 groups are required for comparison'), {
      statusCode: 400,
    });
  }

  const sessionMap = new Map();
  for (const s of allSessions || []) {
    if (s && typeof s.id === 'string') {
      sessionMap.set(s.id, s);
    }
  }

  const groups = groupSpecs.map((spec, idx) => aggregateGroup(spec, idx, sessionMap));
  const base = groups[0];
  const target = groups[1];

  const deltas = {
    sessions_count: computeMetricDelta(base.sessions_count, target.sessions_count),
    turns: computeMetricDelta(base.turns, target.turns),
    input_tokens: computeMetricDelta(base.input_tokens, target.input_tokens),
    cache_read_tokens: computeMetricDelta(base.cache_read_tokens, target.cache_read_tokens),
    output_tokens: computeMetricDelta(base.output_tokens, target.output_tokens),
    total_tokens: computeMetricDelta(base.total_tokens, target.total_tokens),
    cost_usd: computeMetricDelta(base.cost_usd, target.cost_usd, roundUsd),
    cache_hit_ratio: computeMetricDelta(base.cache_hit_ratio, target.cache_hit_ratio, roundRatio),
  };

  return {
    groups,
    deltas,
  };
}
