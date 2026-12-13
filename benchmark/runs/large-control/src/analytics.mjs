import { roundRate, roundUsd } from './pricing.mjs';

const SORT_ALIASES = Object.freeze({
  id: 'id',
  model: 'model',
  startedAt: 'startedAt',
  date: 'startedAt',
  endedAt: 'endedAt',
  totalTokens: 'totalTokens',
  tokens: 'totalTokens',
  inputTokens: 'inputTokens',
  cacheReadTokens: 'cacheReadTokens',
  outputTokens: 'outputTokens',
  costUsd: 'costUsd',
  cost: 'costUsd',
  cacheHitRate: 'cacheHitRate',
  cache: 'cacheHitRate',
  stepCount: 'stepCount',
  turnCount: 'turnCount',
  toolCallCount: 'toolCallCount',
  durationMs: 'durationMs',
});

export function toSessionSummary(session) {
  return {
    id: session.id,
    promptPreview: session.promptPreview,
    model: session.model,
    models: session.models,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    durationMs: session.durationMs,
    stepCount: session.stepCount,
    turnCount: session.turnCount,
    toolCallCount: session.toolCallCount,
    toolsUsed: session.toolsUsed,
    corruptedLines: session.corruptedLines,
    truncatedSteps: session.truncatedSteps,
    inputTokens: session.inputTokens,
    cacheReadTokens: session.cacheReadTokens,
    outputTokens: session.outputTokens,
    totalTokens: session.totalTokens,
    cacheHitRate: session.cacheHitRate,
    costUsd: session.costUsd,
    cacheSavingsUsd: session.cacheSavingsUsd,
  };
}

export function querySessions(sessions, query = {}) {
  let result = sessions.map(toSessionSummary);

  const modelFilter =
    typeof query.model === 'string' ? query.model.trim().toLowerCase() : '';
  if (modelFilter && modelFilter !== 'all') {
    result = result.filter(
      (s) =>
        s.model.toLowerCase() === modelFilter ||
        s.models.some((m) => m.toLowerCase() === modelFilter),
    );
  }

  if (query.minTokens !== undefined && query.minTokens !== null && query.minTokens !== '') {
    const minTokens = Number(query.minTokens);
    if (Number.isFinite(minTokens) && minTokens > 0) {
      result = result.filter((s) => s.totalTokens >= minTokens);
    }
  }

  const search =
    typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  if (search) {
    result = result.filter((s) => {
      const haystack = [
        s.id,
        s.promptPreview,
        s.model,
        ...s.models,
        ...s.toolsUsed,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(search);
    });
  }

  const sortField = SORT_ALIASES[query.sort] ?? 'startedAt';
  const orderDir =
    typeof query.order === 'string' && query.order.toLowerCase() === 'asc'
      ? 1
      : -1;

  result.sort((a, b) => {
    const valA = a[sortField];
    const valB = b[sortField];

    let cmp = 0;
    if (sortField === 'startedAt' || sortField === 'endedAt') {
      const msA = valA ? Date.parse(valA) : -1;
      const msB = valB ? Date.parse(valB) : -1;
      cmp = msA - msB;
    } else if (typeof valA === 'string' || typeof valB === 'string') {
      cmp = String(valA ?? '').localeCompare(String(valB ?? ''));
    } else {
      cmp = (Number(valA) || 0) - (Number(valB) || 0);
    }

    if (cmp !== 0) return cmp * orderDir;
    return a.id.localeCompare(b.id);
  });

  return result;
}

export function computeAnalytics(sessions) {
  let activeSessions = 0;
  let totalSteps = 0;
  let totalTurns = 0;
  let totalToolCalls = 0;
  let totalCorruptedLines = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let costRaw = 0;
  let cacheSavingsRaw = 0;

  const modelMap = new Map();
  const dayMap = new Map();

  const bucketCounts = [
    { label: '0%', min: 0, max: 0, count: 0 },
    { label: '1-25%', min: 0.0001, max: 0.25, count: 0 },
    { label: '25-50%', min: 0.25, max: 0.5, count: 0 },
    { label: '50-75%', min: 0.5, max: 0.75, count: 0 },
    { label: '75-100%', min: 0.75, max: 1, count: 0 },
  ];
  let noPromptSessions = 0;

  for (const session of sessions) {
    if (session.totalTokens > 0) {
      activeSessions += 1;
    }
    totalSteps += session.stepCount;
    totalTurns += session.turnCount;
    totalToolCalls += session.toolCallCount;
    totalCorruptedLines += session.corruptedLines;
    inputTokens += session.inputTokens;
    cacheReadTokens += session.cacheReadTokens;
    outputTokens += session.outputTokens;
    costRaw += session.costUsd;
    cacheSavingsRaw += session.cacheSavingsUsd;

    const sessionPromptTokens = session.inputTokens + session.cacheReadTokens;
    if (sessionPromptTokens === 0) {
      noPromptSessions += 1;
    } else {
      const rate = session.cacheHitRate;
      if (rate <= 0) {
        bucketCounts[0].count += 1;
      } else if (rate <= 0.25) {
        bucketCounts[1].count += 1;
      } else if (rate <= 0.5) {
        bucketCounts[2].count += 1;
      } else if (rate <= 0.75) {
        bucketCounts[3].count += 1;
      } else {
        bucketCounts[4].count += 1;
      }
    }

    for (const step of session.steps ?? []) {
      const stepModel = step.model;
      const hasUsage = Boolean(stepModel) || step.totalTokens > 0;
      if (hasUsage) {
        const modelKey = stepModel || 'unknown';
        let mEntry = modelMap.get(modelKey);
        if (!mEntry) {
          mEntry = {
            model: modelKey,
            sessionIds: new Set(),
            turns: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costRaw: 0,
            cacheSavingsRaw: 0,
          };
          modelMap.set(modelKey, mEntry);
        }
        mEntry.sessionIds.add(session.id);
        mEntry.turns += 1;
        mEntry.inputTokens += step.inputTokens;
        mEntry.cacheReadTokens += step.cacheReadTokens;
        mEntry.outputTokens += step.outputTokens;
        mEntry.totalTokens += step.totalTokens;
        mEntry.costRaw += step.costUsd;
        mEntry.cacheSavingsRaw += step.cacheSavingsUsd;
      }

      const ts = step.createdAt ?? session.startedAt;
      if (ts) {
        const dayKey = ts.slice(0, 10);
        let dEntry = dayMap.get(dayKey);
        if (!dEntry) {
          dEntry = {
            day: dayKey,
            sessionIds: new Set(),
            turns: 0,
            inputTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costRaw: 0,
            cacheSavingsRaw: 0,
          };
          dayMap.set(dayKey, dEntry);
        }
        dEntry.sessionIds.add(session.id);
        if (hasUsage) {
          dEntry.turns += 1;
          dEntry.inputTokens += step.inputTokens;
          dEntry.cacheReadTokens += step.cacheReadTokens;
          dEntry.outputTokens += step.outputTokens;
          dEntry.totalTokens += step.totalTokens;
          dEntry.costRaw += step.costUsd;
          dEntry.cacheSavingsRaw += step.cacheSavingsUsd;
        }
      }
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const totalPromptTokens = inputTokens + cacheReadTokens;
  const cacheHitRate =
    totalPromptTokens > 0 ? roundRate(cacheReadTokens / totalPromptTokens) : 0;
  const sessionCount = sessions.length;

  const totals = {
    sessions: sessionCount,
    activeSessions,
    steps: totalSteps,
    turns: totalTurns,
    toolCalls: totalToolCalls,
    corruptedLines: totalCorruptedLines,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    costUsd: roundUsd(costRaw),
    cacheSavingsUsd: roundUsd(cacheSavingsRaw),
    cacheHitRate,
    avgTokensPerSession: sessionCount > 0 ? Math.round(totalTokens / sessionCount) : 0,
    avgCostPerSessionUsd: sessionCount > 0 ? roundUsd(costRaw / sessionCount) : 0,
  };

  const by_model = Array.from(modelMap.values())
    .map((m) => {
      const promptTokens = m.inputTokens + m.cacheReadTokens;
      return {
        model: m.model,
        sessions: m.sessionIds.size,
        turns: m.turns,
        inputTokens: m.inputTokens,
        cacheReadTokens: m.cacheReadTokens,
        outputTokens: m.outputTokens,
        totalTokens: m.totalTokens,
        costUsd: roundUsd(m.costRaw),
        cacheSavingsUsd: roundUsd(m.cacheSavingsRaw),
        cacheHitRate:
          promptTokens > 0 ? roundRate(m.cacheReadTokens / promptTokens) : 0,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));

  const by_day = Array.from(dayMap.values())
    .map((d) => {
      const promptTokens = d.inputTokens + d.cacheReadTokens;
      return {
        day: d.day,
        sessions: d.sessionIds.size,
        turns: d.turns,
        inputTokens: d.inputTokens,
        cacheReadTokens: d.cacheReadTokens,
        outputTokens: d.outputTokens,
        totalTokens: d.totalTokens,
        costUsd: roundUsd(d.costRaw),
        cacheSavingsUsd: roundUsd(d.cacheSavingsRaw),
        cacheHitRate:
          promptTokens > 0 ? roundRate(d.cacheReadTokens / promptTokens) : 0,
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day));

  const cache_distribution = {
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalPromptTokens,
    cacheHitRate,
    cacheSavingsUsd: roundUsd(cacheSavingsRaw),
    noPromptSessions,
    buckets: bucketCounts,
  };

  return {
    totals,
    by_model,
    by_day,
    cache_distribution,
  };
}
