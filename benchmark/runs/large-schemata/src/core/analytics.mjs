import { roundUsd } from './pricing.mjs';

const SORTABLE_NUMERIC_FIELDS = new Set([
  'totalTokens',
  'inputTokens',
  'cacheReadTokens',
  'outputTokens',
  'cacheHitRate',
  'totalCostUsd',
  'cacheSavingsUsd',
  'stepCount',
  'turnCount',
  'toolCallCount',
  'durationMs',
  'corruptedLines',
]);

const SORTABLE_STRING_FIELDS = new Set(['id', 'model', 'startedAt', 'endedAt', 'day']);

function rate(cacheReadTokens, inputTokens) {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) return 0;
  return Math.round((cacheReadTokens / denom) * 10000) / 10000;
}

/**
 * Filter and sort session summaries according to query parameters.
 */
export function querySessions(sessions, query = {}) {
  let list = Array.isArray(sessions) ? sessions.slice() : [];

  const modelFilter = typeof query.model === 'string' ? query.model.trim().toLowerCase() : '';
  if (modelFilter && modelFilter !== 'all') {
    list = list.filter((s) => {
      if (String(s.model || '').toLowerCase() === modelFilter) return true;
      if (Array.isArray(s.models)) {
        return s.models.some((m) => String(m).toLowerCase() === modelFilter);
      }
      return false;
    });
  }

  if (query.minTokens !== undefined && query.minTokens !== null && String(query.minTokens).trim() !== '') {
    const minTokens = Number(query.minTokens);
    if (Number.isFinite(minTokens)) {
      list = list.filter((s) => (Number(s.totalTokens) || 0) >= minTokens);
    }
  }

  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  if (search) {
    list = list.filter((s) => {
      const hay = [
        s.id || '',
        s.prompt || '',
        s.model || '',
        Array.isArray(s.models) ? s.models.join(' ') : '',
        s.day || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(search);
    });
  }

  const sortField = typeof query.sort === 'string' && query.sort.trim() ? query.sort.trim() : 'startedAt';
  const order = String(query.order || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  list.sort((a, b) => {
    let cmp = 0;
    if (SORTABLE_NUMERIC_FIELDS.has(sortField)) {
      cmp = (Number(a[sortField]) || 0) - (Number(b[sortField]) || 0);
    } else if (SORTABLE_STRING_FIELDS.has(sortField)) {
      cmp = String(a[sortField] || '').localeCompare(String(b[sortField] || ''));
    } else {
      cmp = String(a.startedAt || '').localeCompare(String(b.startedAt || ''));
    }
    if (cmp === 0) {
      return String(a.id || '').localeCompare(String(b.id || ''));
    }
    return cmp * order;
  });

  return list;
}

/**
 * Compute full analytics rollups across sessions (totals, by_model, by_day, cache_distribution).
 */
export function computeAnalytics(sessionsWithSteps) {
  const sessions = Array.isArray(sessionsWithSteps) ? sessionsWithSteps : [];

  const totals = {
    sessions: sessions.length,
    steps: 0,
    turns: 0,
    toolCalls: 0,
    corruptedLines: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    inputCostUsd: 0,
    cacheReadCostUsd: 0,
    outputCostUsd: 0,
    totalCostUsd: 0,
    cacheSavingsUsd: 0,
  };

  const modelMap = new Map();
  const dayMap = new Map();

  const buckets = [
    { label: '0%', min: 0, max: 0, count: 0, tokens: 0 },
    { label: '1-25%', min: 0.0001, max: 0.25, count: 0, tokens: 0 },
    { label: '26-50%', min: 0.2501, max: 0.5, count: 0, tokens: 0 },
    { label: '51-75%', min: 0.5001, max: 0.75, count: 0, tokens: 0 },
    { label: '76-100%', min: 0.7501, max: 1, count: 0, tokens: 0 },
  ];

  function ensureModel(modelName) {
    if (!modelMap.has(modelName)) {
      modelMap.set(modelName, {
        model: modelName,
        sessionIds: new Set(),
        turns: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        inputCostUsd: 0,
        cacheReadCostUsd: 0,
        outputCostUsd: 0,
        totalCostUsd: 0,
        cacheSavingsUsd: 0,
      });
    }
    return modelMap.get(modelName);
  }

  function ensureDay(dayKey) {
    if (!dayMap.has(dayKey)) {
      dayMap.set(dayKey, {
        day: dayKey,
        sessions: 0,
        turns: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        cacheSavingsUsd: 0,
      });
    }
    return dayMap.get(dayKey);
  }

  for (const session of sessions) {
    totals.steps += Number(session.stepCount) || 0;
    totals.turns += Number(session.turnCount) || 0;
    totals.toolCalls += Number(session.toolCallCount) || 0;
    totals.corruptedLines += Number(session.corruptedLines) || 0;
    totals.inputTokens += Number(session.inputTokens) || 0;
    totals.cacheReadTokens += Number(session.cacheReadTokens) || 0;
    totals.outputTokens += Number(session.outputTokens) || 0;
    totals.totalTokens += Number(session.totalTokens) || 0;
    totals.inputCostUsd += Number(session.inputCostUsd) || 0;
    totals.cacheReadCostUsd += Number(session.cacheReadCostUsd) || 0;
    totals.outputCostUsd += Number(session.outputCostUsd) || 0;
    totals.totalCostUsd += Number(session.totalCostUsd) || 0;
    totals.cacheSavingsUsd += Number(session.cacheSavingsUsd) || 0;

    // Day rollup
    const dayKey = session.day || 'unknown';
    const dayEntry = ensureDay(dayKey);
    dayEntry.sessions += 1;
    dayEntry.turns += Number(session.turnCount) || 0;
    dayEntry.inputTokens += Number(session.inputTokens) || 0;
    dayEntry.cacheReadTokens += Number(session.cacheReadTokens) || 0;
    dayEntry.outputTokens += Number(session.outputTokens) || 0;
    dayEntry.totalTokens += Number(session.totalTokens) || 0;
    dayEntry.totalCostUsd += Number(session.totalCostUsd) || 0;
    dayEntry.cacheSavingsUsd += Number(session.cacheSavingsUsd) || 0;

    // Model rollup (step-level when steps exist, fallback to session summary)
    if (Array.isArray(session.steps) && session.steps.length > 0) {
      for (const step of session.steps) {
        if (!step.model && (Number(step.totalTokens) || 0) === 0) continue;
        const mName = step.model || session.model || 'unknown';
        const mEntry = ensureModel(mName);
        mEntry.sessionIds.add(session.id);
        if (step.type === 'PLANNER_RESPONSE' || (Number(step.totalTokens) || 0) > 0) {
          mEntry.turns += 1;
        }
        mEntry.inputTokens += Number(step.inputTokens) || 0;
        mEntry.cacheReadTokens += Number(step.cacheReadTokens) || 0;
        mEntry.outputTokens += Number(step.outputTokens) || 0;
        mEntry.totalTokens += Number(step.totalTokens) || 0;
        if (step.cost) {
          mEntry.inputCostUsd += Number(step.cost.inputCostUsd) || 0;
          mEntry.cacheReadCostUsd += Number(step.cost.cacheReadCostUsd) || 0;
          mEntry.outputCostUsd += Number(step.cost.outputCostUsd) || 0;
          mEntry.totalCostUsd += Number(step.cost.totalCostUsd) || 0;
          mEntry.cacheSavingsUsd += Number(step.cost.cacheSavingsUsd) || 0;
        }
      }
    } else if ((Number(session.totalTokens) || 0) > 0) {
      const mName = session.model || 'unknown';
      const mEntry = ensureModel(mName);
      mEntry.sessionIds.add(session.id);
      mEntry.turns += Number(session.turnCount) || 0;
      mEntry.inputTokens += Number(session.inputTokens) || 0;
      mEntry.cacheReadTokens += Number(session.cacheReadTokens) || 0;
      mEntry.outputTokens += Number(session.outputTokens) || 0;
      mEntry.totalTokens += Number(session.totalTokens) || 0;
      mEntry.inputCostUsd += Number(session.inputCostUsd) || 0;
      mEntry.cacheReadCostUsd += Number(session.cacheReadCostUsd) || 0;
      mEntry.outputCostUsd += Number(session.outputCostUsd) || 0;
      mEntry.totalCostUsd += Number(session.totalCostUsd) || 0;
      mEntry.cacheSavingsUsd += Number(session.cacheSavingsUsd) || 0;
    }

    // Cache hit rate distribution bucket
    const hr = Number(session.cacheHitRate) || 0;
    let bucket;
    if (hr <= 0) {
      bucket = buckets[0];
    } else if (hr <= 0.25) {
      bucket = buckets[1];
    } else if (hr <= 0.5) {
      bucket = buckets[2];
    } else if (hr <= 0.75) {
      bucket = buckets[3];
    } else {
      bucket = buckets[4];
    }
    bucket.count += 1;
    bucket.tokens += Number(session.totalTokens) || 0;
  }

  totals.cacheHitRate = rate(totals.cacheReadTokens, totals.inputTokens);
  totals.inputCostUsd = roundUsd(totals.inputCostUsd);
  totals.cacheReadCostUsd = roundUsd(totals.cacheReadCostUsd);
  totals.outputCostUsd = roundUsd(totals.outputCostUsd);
  totals.totalCostUsd = roundUsd(totals.totalCostUsd);
  totals.cacheSavingsUsd = roundUsd(totals.cacheSavingsUsd);

  const by_model = Array.from(modelMap.values())
    .map((m) => ({
      model: m.model,
      sessions: m.sessionIds.size,
      turns: m.turns,
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      outputTokens: m.outputTokens,
      totalTokens: m.totalTokens,
      cacheHitRate: rate(m.cacheReadTokens, m.inputTokens),
      inputCostUsd: roundUsd(m.inputCostUsd),
      cacheReadCostUsd: roundUsd(m.cacheReadCostUsd),
      outputCostUsd: roundUsd(m.outputCostUsd),
      totalCostUsd: roundUsd(m.totalCostUsd),
      cacheSavingsUsd: roundUsd(m.cacheSavingsUsd),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const by_day = Array.from(dayMap.values())
    .map((d) => ({
      day: d.day,
      sessions: d.sessions,
      turns: d.turns,
      inputTokens: d.inputTokens,
      cacheReadTokens: d.cacheReadTokens,
      outputTokens: d.outputTokens,
      totalTokens: d.totalTokens,
      cacheHitRate: rate(d.cacheReadTokens, d.inputTokens),
      totalCostUsd: roundUsd(d.totalCostUsd),
      cacheSavingsUsd: roundUsd(d.cacheSavingsUsd),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const cache_distribution = {
    overallCacheHitRate: totals.cacheHitRate,
    totalCacheReadTokens: totals.cacheReadTokens,
    totalUncachedInputTokens: totals.inputTokens,
    totalOutputTokens: totals.outputTokens,
    buckets,
  };

  return {
    totals,
    by_model,
    by_day,
    cache_distribution,
  };
}
