import { roundRate, roundUsd } from './pricing.mjs';

function createValidationError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function roundPct(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function computeMetricDelta(baseValue, targetValue, roundDiff = (v) => v) {
  const base = Number(baseValue) || 0;
  const target = Number(targetValue) || 0;
  const diff = roundDiff(target - base);

  let pct_change;
  if (base === 0) {
    pct_change = target === 0 ? 0 : null;
  } else {
    pct_change = roundPct(((target - base) / base) * 100);
  }

  return { diff, pct_change };
}

export function validateGroupSpecs(groupsSpec) {
  if (!Array.isArray(groupsSpec) || groupsSpec.length < 2) {
    throw createValidationError('Request must include a "groups" array with at least 2 groups.');
  }

  return groupsSpec.map((group, idx) => {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw createValidationError(`groups[${idx}] must be an object with "name" and "sessionIds".`);
    }

    const name = typeof group.name === 'string' ? group.name.trim() : '';
    if (!name) {
      throw createValidationError(`groups[${idx}].name must be a non-empty string.`);
    }

    if (!Array.isArray(group.sessionIds)) {
      throw createValidationError(`groups[${idx}].sessionIds must be an array of session IDs.`);
    }

    const seen = new Set();
    const sessionIds = [];
    for (let j = 0; j < group.sessionIds.length; j += 1) {
      const rawId = group.sessionIds[j];
      if (typeof rawId !== 'string' || rawId.trim().length === 0) {
        throw createValidationError(
          `groups[${idx}].sessionIds[${j}] must be a non-empty string.`,
        );
      }
      const id = rawId.trim();
      if (!seen.has(id)) {
        seen.add(id);
        sessionIds.push(id);
      }
    }

    return { name, sessionIds };
  });
}

export function aggregateGroup(sessionMap, { name, sessionIds }) {
  let sessionsCount = 0;
  let turns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let costRaw = 0;

  for (const id of sessionIds) {
    const session = sessionMap.get(id);
    if (!session) continue;
    sessionsCount += 1;
    turns += Number(session.turnCount) || 0;
    inputTokens += Number(session.inputTokens) || 0;
    cacheReadTokens += Number(session.cacheReadTokens) || 0;
    outputTokens += Number(session.outputTokens) || 0;
    costRaw += Number(session.costUsd) || 0;
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const promptTokens = inputTokens + cacheReadTokens;
  const cacheHitRatio = promptTokens > 0 ? roundRate(cacheReadTokens / promptTokens) : 0;

  return {
    name,
    sessionIds,
    sessions_count: sessionsCount,
    turns,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cost_usd: roundUsd(costRaw),
    cache_hit_ratio: cacheHitRatio,
  };
}

export function compareGroups(sessions, groupsSpec) {
  const normalizedSpecs = validateGroupSpecs(groupsSpec);
  const sessionMap = new Map();
  for (const session of sessions || []) {
    if (session && typeof session.id === 'string') {
      sessionMap.set(session.id, session);
    }
  }

  const groups = normalizedSpecs.map((spec) => aggregateGroup(sessionMap, spec));
  const [groupA, groupB] = groups;

  const deltas = {
    baseline: groupA.name,
    target: groupB.name,
    sessions_count: computeMetricDelta(groupA.sessions_count, groupB.sessions_count),
    turns: computeMetricDelta(groupA.turns, groupB.turns),
    input_tokens: computeMetricDelta(groupA.input_tokens, groupB.input_tokens),
    cache_read_tokens: computeMetricDelta(groupA.cache_read_tokens, groupB.cache_read_tokens),
    output_tokens: computeMetricDelta(groupA.output_tokens, groupB.output_tokens),
    total_tokens: computeMetricDelta(groupA.total_tokens, groupB.total_tokens),
    cost_usd: computeMetricDelta(groupA.cost_usd, groupB.cost_usd, roundUsd),
    cache_hit_ratio: computeMetricDelta(groupA.cache_hit_ratio, groupB.cache_hit_ratio, roundRate),
  };

  return { groups, deltas };
}
