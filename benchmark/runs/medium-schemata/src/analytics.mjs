import {
  computeSessionUsageByModel,
  estimateSessionCostUsd,
} from './budgets.mjs';
import { computeCacheHitRatio } from './parser.mjs';

export const DEFAULT_MAX_TOKENS = 150000;

export const ALLOWED_SORT_FIELDS = new Set([
  'total_tokens',
  'input_tokens',
  'output_tokens',
  'turns',
  'duration_sec',
]);

export function omitSteps(session) {
  const { steps: _steps, ...summary } = session;
  return summary;
}

export function buildSummary(sessions) {
  let totalTurns = 0;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;

  const modelBuckets = new Map();
  const dayBuckets = new Map();

  for (const session of sessions) {
    totalTurns += session.turns;
    totalInput += session.input_tokens;
    totalCacheRead += session.cache_read_tokens;
    totalOutput += session.output_tokens;

    const steps = Array.isArray(session.steps) ? session.steps : [];
    for (const step of steps) {
      const modelName = typeof step.model === 'string' && step.model.length > 0
        ? step.model
        : 'unknown';

      let bucket = modelBuckets.get(modelName);
      if (!bucket) {
        bucket = {
          sessionIds: new Set(),
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
        };
        modelBuckets.set(modelName, bucket);
      }

      bucket.sessionIds.add(session.id);
      bucket.turns += 1;
      bucket.input_tokens += Number(step.input_tokens) || 0;
      bucket.cache_read_tokens += Number(step.cache_read_tokens) || 0;
      bucket.output_tokens += Number(step.output_tokens) || 0;
    }

    if (typeof session.created_at === 'string' && session.created_at.length >= 10) {
      const dayKey = session.created_at.slice(0, 10);
      let dayBucket = dayBuckets.get(dayKey);
      if (!dayBucket) {
        dayBucket = {
          sessions: 0,
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
        };
        dayBuckets.set(dayKey, dayBucket);
      }
      dayBucket.sessions += 1;
      dayBucket.turns += session.turns;
      dayBucket.input_tokens += session.input_tokens;
      dayBucket.cache_read_tokens += session.cache_read_tokens;
      dayBucket.output_tokens += session.output_tokens;
    }
  }

  const byModel = {};
  for (const modelName of [...modelBuckets.keys()].sort()) {
    const b = modelBuckets.get(modelName);
    byModel[modelName] = {
      sessions: b.sessionIds.size,
      turns: b.turns,
      input_tokens: b.input_tokens,
      cache_read_tokens: b.cache_read_tokens,
      output_tokens: b.output_tokens,
      total_tokens: b.input_tokens + b.cache_read_tokens + b.output_tokens,
      cache_hit_ratio: computeCacheHitRatio(b.input_tokens, b.cache_read_tokens),
    };
  }

  const byDay = {};
  for (const dayKey of [...dayBuckets.keys()].sort()) {
    const b = dayBuckets.get(dayKey);
    byDay[dayKey] = {
      sessions: b.sessions,
      turns: b.turns,
      input_tokens: b.input_tokens,
      cache_read_tokens: b.cache_read_tokens,
      output_tokens: b.output_tokens,
      total_tokens: b.input_tokens + b.cache_read_tokens + b.output_tokens,
      cache_hit_ratio: computeCacheHitRatio(b.input_tokens, b.cache_read_tokens),
    };
  }

  return {
    totals: {
      sessions: sessions.length,
      turns: totalTurns,
      input_tokens: totalInput,
      cache_read_tokens: totalCacheRead,
      output_tokens: totalOutput,
      total_tokens: totalInput + totalCacheRead + totalOutput,
      cache_hit_ratio: computeCacheHitRatio(totalInput, totalCacheRead),
    },
    by_model: byModel,
    by_day: byDay,
  };
}

export function filterAndSortSessions(sessions, { model, minTokens, sort, order } = {}) {
  let result = sessions.map(omitSteps);

  if (typeof model === 'string' && model.length > 0) {
    result = result.filter((session) => Array.isArray(session.models) && session.models.includes(model));
  }

  if (minTokens !== undefined && minTokens !== null && minTokens !== '') {
    const parsedMin = Number(minTokens);
    if (Number.isFinite(parsedMin)) {
      result = result.filter((session) => session.total_tokens >= parsedMin);
    }
  }

  if (typeof sort === 'string' && ALLOWED_SORT_FIELDS.has(sort)) {
    const direction = order === 'asc' ? 1 : -1;
    result.sort((a, b) => {
      const diff = (a[sort] - b[sort]) * direction;
      if (diff !== 0) {
        return diff;
      }
      return a.id.localeCompare(b.id);
    });
  } else {
    result.sort((a, b) => a.id.localeCompare(b.id));
  }

  return result;
}

export function computeAlerts(
  sessions,
  { maxTokens, defaultMaxTokens = DEFAULT_MAX_TOKENS, budgets = null } = {},
) {
  const parsedDefault = Number(defaultMaxTokens);
  const fallbackThreshold = Number.isFinite(parsedDefault) ? parsedDefault : DEFAULT_MAX_TOKENS;

  let globalTokenThreshold = fallbackThreshold;
  let globalTokenSource = 'default';

  if (maxTokens !== undefined && maxTokens !== null && maxTokens !== '') {
    const parsedExplicit = Number(maxTokens);
    if (Number.isFinite(parsedExplicit)) {
      globalTokenThreshold = parsedExplicit;
      globalTokenSource = 'override';
    }
  } else if (
    budgets &&
    typeof budgets.globalMaxTokens === 'number' &&
    Number.isFinite(budgets.globalMaxTokens)
  ) {
    globalTokenThreshold = budgets.globalMaxTokens;
    globalTokenSource = 'budget';
  }

  const globalTokenAlerts = sessions
    .filter((session) => session.total_tokens > globalTokenThreshold)
    .sort((a, b) => {
      const diff = b.total_tokens - a.total_tokens;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    })
    .map((session) => ({
      id: session.id,
      session_id: session.id,
      type: 'TOKEN_THRESHOLD_EXCEEDED',
      scope: 'global',
      source: globalTokenSource,
      severity: 'warning',
      total_tokens: session.total_tokens,
      threshold: globalTokenThreshold,
      exceeded_by: session.total_tokens - globalTokenThreshold,
      turns: session.turns,
      models: session.models,
      created_at: session.created_at,
      message: `Session ${session.id} exceeded token threshold (${session.total_tokens} > ${globalTokenThreshold})`,
    }));

  const globalCostAlerts = [];
  if (
    budgets &&
    typeof budgets.globalMaxCostUsd === 'number' &&
    Number.isFinite(budgets.globalMaxCostUsd)
  ) {
    const costLimit = budgets.globalMaxCostUsd;
    for (const session of sessions) {
      const costUsd = estimateSessionCostUsd(session);
      if (costUsd > costLimit) {
        globalCostAlerts.push({
          id: session.id,
          session_id: session.id,
          type: 'COST_THRESHOLD_EXCEEDED',
          scope: 'global',
          source: 'budget',
          severity: 'warning',
          cost_usd: costUsd,
          threshold: costLimit,
          exceeded_by: Number((costUsd - costLimit).toFixed(6)),
          total_tokens: session.total_tokens,
          turns: session.turns,
          models: session.models,
          created_at: session.created_at,
          message: `Session ${session.id} exceeded global cost budget ($${costUsd.toFixed(4)} > $${costLimit.toFixed(4)})`,
        });
      }
    }
    globalCostAlerts.sort((a, b) => {
      const diff = b.cost_usd - a.cost_usd;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
  }

  const perModelAlerts = [];
  if (budgets && budgets.perModel && typeof budgets.perModel === 'object') {
    const modelNames = Object.keys(budgets.perModel).sort();
    for (const modelName of modelNames) {
      const limits = budgets.perModel[modelName];
      if (!limits || typeof limits !== 'object') {
        continue;
      }
      const hasTokenLimit =
        typeof limits.maxTokens === 'number' && Number.isFinite(limits.maxTokens);
      const hasCostLimit =
        typeof limits.maxCostUsd === 'number' && Number.isFinite(limits.maxCostUsd);
      if (!hasTokenLimit && !hasCostLimit) {
        continue;
      }

      const modelBatch = [];
      for (const session of sessions) {
        const usageByModel = computeSessionUsageByModel(session);
        const modelUsage = usageByModel.get(modelName);
        if (!modelUsage) {
          continue;
        }

        if (hasTokenLimit && modelUsage.total_tokens > limits.maxTokens) {
          modelBatch.push({
            id: session.id,
            session_id: session.id,
            type: 'MODEL_TOKEN_BUDGET_EXCEEDED',
            scope: 'perModel',
            source: 'budget',
            model: modelName,
            severity: 'warning',
            total_tokens: modelUsage.total_tokens,
            threshold: limits.maxTokens,
            exceeded_by: modelUsage.total_tokens - limits.maxTokens,
            turns: modelUsage.turns,
            models: session.models,
            created_at: session.created_at,
            message: `Session ${session.id} exceeded ${modelName} token budget (${modelUsage.total_tokens} > ${limits.maxTokens})`,
          });
        }

        if (hasCostLimit && modelUsage.cost_usd > limits.maxCostUsd) {
          modelBatch.push({
            id: session.id,
            session_id: session.id,
            type: 'MODEL_COST_BUDGET_EXCEEDED',
            scope: 'perModel',
            source: 'budget',
            model: modelName,
            severity: 'warning',
            cost_usd: modelUsage.cost_usd,
            threshold: limits.maxCostUsd,
            exceeded_by: Number((modelUsage.cost_usd - limits.maxCostUsd).toFixed(6)),
            total_tokens: modelUsage.total_tokens,
            turns: modelUsage.turns,
            models: session.models,
            created_at: session.created_at,
            message: `Session ${session.id} exceeded ${modelName} cost budget ($${modelUsage.cost_usd.toFixed(4)} > $${limits.maxCostUsd.toFixed(4)})`,
          });
        }
      }

      modelBatch.sort((a, b) => {
        const diff = b.exceeded_by - a.exceeded_by;
        if (diff !== 0) {
          return diff;
        }
        const typeDiff = a.type.localeCompare(b.type);
        return typeDiff !== 0 ? typeDiff : a.id.localeCompare(b.id);
      });
      perModelAlerts.push(...modelBatch);
    }
  }

  return {
    alerts: [...globalTokenAlerts, ...globalCostAlerts, ...perModelAlerts],
  };
}

function computePctChange(aVal, bVal) {
  if (bVal === 0) {
    return aVal === 0 ? 0 : null;
  }
  return Number((((aVal - bVal) / bVal) * 100).toFixed(2));
}

export function compareSessions(sessionA, sessionB) {
  const a = omitSteps(sessionA);
  const b = omitSteps(sessionB);

  const delta = {
    input_tokens: a.input_tokens - b.input_tokens,
    cache_read_tokens: a.cache_read_tokens - b.cache_read_tokens,
    output_tokens: a.output_tokens - b.output_tokens,
    total_tokens: a.total_tokens - b.total_tokens,
    turns: a.turns - b.turns,
    cache_hit_ratio: Number((a.cache_hit_ratio - b.cache_hit_ratio).toFixed(4)),
  };

  const pct_change = {
    input_tokens: computePctChange(a.input_tokens, b.input_tokens),
    cache_read_tokens: computePctChange(a.cache_read_tokens, b.cache_read_tokens),
    output_tokens: computePctChange(a.output_tokens, b.output_tokens),
    total_tokens: computePctChange(a.total_tokens, b.total_tokens),
    turns: computePctChange(a.turns, b.turns),
  };

  return { a, b, delta, pct_change };
}

export const CSV_EXPORT_HEADERS = [
  'id',
  'turns',
  'input_tokens',
  'cache_read_tokens',
  'output_tokens',
  'total_tokens',
  'cache_hit_ratio',
  'models',
  'duration_sec',
  'created_at',
  'skipped_lines',
];

function escapeCsvField(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatSessionsCsv(sessions) {
  const lines = [CSV_EXPORT_HEADERS.join(',')];
  for (const session of sessions) {
    const row = [
      session.id,
      session.turns,
      session.input_tokens,
      session.cache_read_tokens,
      session.output_tokens,
      session.total_tokens,
      session.cache_hit_ratio,
      Array.isArray(session.models) ? session.models.join(';') : '',
      session.duration_sec,
      session.created_at ?? '',
      session.skipped_lines,
    ];
    lines.push(row.map(escapeCsvField).join(','));
  }
  return lines.join('\n');
}

function renderTable(headers, rows) {
  const widths = headers.map((header, idx) => {
    let max = String(header).length;
    for (const row of rows) {
      const len = String(row[idx]).length;
      if (len > max) {
        max = len;
      }
    }
    return max;
  });

  const formatRow = (cols) =>
    cols.map((col, idx) => String(col).padEnd(widths[idx])).join('  ');
  const separator = widths.map((w) => '-'.repeat(w)).join('  ');

  return [formatRow(headers), separator, ...rows.map(formatRow)].join('\n');
}

export function formatSummaryTable(summary) {
  const lines = [];
  const t = summary.totals;

  lines.push('=== TOTALS ===');
  lines.push(
    renderTable(
      ['Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit'],
      [
        [
          t.sessions,
          t.turns,
          t.input_tokens,
          t.cache_read_tokens,
          t.output_tokens,
          t.total_tokens,
          `${(t.cache_hit_ratio * 100).toFixed(2)}%`,
        ],
      ],
    ),
  );

  const modelEntries = Object.entries(summary.by_model);
  if (modelEntries.length > 0) {
    lines.push('');
    lines.push('=== BY MODEL ===');
    lines.push(
      renderTable(
        ['Model', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit'],
        modelEntries.map(([model, m]) => [
          model,
          m.sessions,
          m.turns,
          m.input_tokens,
          m.cache_read_tokens,
          m.output_tokens,
          m.total_tokens,
          `${(m.cache_hit_ratio * 100).toFixed(2)}%`,
        ]),
      ),
    );
  }

  const dayEntries = Object.entries(summary.by_day);
  if (dayEntries.length > 0) {
    lines.push('');
    lines.push('=== BY DAY ===');
    lines.push(
      renderTable(
        ['Day', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit'],
        dayEntries.map(([day, d]) => [
          day,
          d.sessions,
          d.turns,
          d.input_tokens,
          d.cache_read_tokens,
          d.output_tokens,
          d.total_tokens,
          `${(d.cache_hit_ratio * 100).toFixed(2)}%`,
        ]),
      ),
    );
  }

  return lines.join('\n');
}
