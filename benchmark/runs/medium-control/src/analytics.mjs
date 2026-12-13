import { estimateSessionCostUsd, getSessionModelUsage } from './budgets.mjs';
import { computeCacheHitRatio } from './parser.mjs';

export const DEFAULT_MAX_TOKENS = 150000;

export const VALID_SORT_FIELDS = new Set([
  'total_tokens',
  'input_tokens',
  'output_tokens',
  'turns',
  'duration_sec',
]);

export function toSessionSummary(session) {
  return {
    id: session.id,
    turns: session.turns,
    input_tokens: session.input_tokens,
    cache_read_tokens: session.cache_read_tokens,
    output_tokens: session.output_tokens,
    total_tokens: session.total_tokens,
    cache_hit_ratio: session.cache_hit_ratio,
    models: Array.isArray(session.models) ? [...session.models] : [],
    skipped_lines: session.skipped_lines,
    duration_sec: session.duration_sec,
    created_at: session.created_at,
  };
}

export function querySessions(sessions, { model, minTokens, sort, order = 'desc' } = {}) {
  let result = [...sessions];

  if (typeof model === 'string' && model.trim().length > 0) {
    const targetModel = model.trim();
    result = result.filter(
      (session) => Array.isArray(session.models) && session.models.includes(targetModel),
    );
  }

  if (minTokens !== undefined && minTokens !== null && minTokens !== '') {
    const minVal = Number(minTokens);
    if (!Number.isFinite(minVal) || minVal < 0) {
      throw new RangeError(`Invalid minTokens value: ${minTokens}`);
    }
    result = result.filter((session) => session.total_tokens >= minVal);
  }

  if (typeof sort === 'string' && sort.trim().length > 0) {
    const field = sort.trim();
    if (!VALID_SORT_FIELDS.has(field)) {
      throw new RangeError(
        `Invalid sort field: ${field}. Allowed: ${[...VALID_SORT_FIELDS].join(', ')}`,
      );
    }
    const direction = order === 'asc' ? 1 : -1;
    result.sort((a, b) => {
      const diff = (a[field] - b[field]) * direction;
      if (diff !== 0) {
        return diff;
      }
      return a.id.localeCompare(b.id);
    });
  } else {
    result.sort((a, b) => a.id.localeCompare(b.id));
  }

  return result.map(toSessionSummary);
}

function finalizeBucket(bucket) {
  const totalTokens = bucket.input_tokens + bucket.cache_read_tokens + bucket.output_tokens;
  return {
    sessions: bucket.sessions,
    turns: bucket.turns,
    input_tokens: bucket.input_tokens,
    cache_read_tokens: bucket.cache_read_tokens,
    output_tokens: bucket.output_tokens,
    total_tokens: totalTokens,
    cache_hit_ratio: computeCacheHitRatio(bucket.input_tokens, bucket.cache_read_tokens),
  };
}

export function summarizeSessions(sessions) {
  const totalBucket = {
    sessions: sessions.length,
    turns: 0,
    input_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
  };

  const modelMap = new Map();
  const dayMap = new Map();

  for (const session of sessions) {
    totalBucket.turns += session.turns;
    totalBucket.input_tokens += session.input_tokens;
    totalBucket.cache_read_tokens += session.cache_read_tokens;
    totalBucket.output_tokens += session.output_tokens;

    if (typeof session.created_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(session.created_at)) {
      const dayKey = session.created_at.slice(0, 10);
      let dayBucket = dayMap.get(dayKey);
      if (!dayBucket) {
        dayBucket = {
          sessions: 0,
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
        };
        dayMap.set(dayKey, dayBucket);
      }
      dayBucket.sessions += 1;
      dayBucket.turns += session.turns;
      dayBucket.input_tokens += session.input_tokens;
      dayBucket.cache_read_tokens += session.cache_read_tokens;
      dayBucket.output_tokens += session.output_tokens;
    }

    const steps = Array.isArray(session.steps) ? session.steps : [];
    for (const step of steps) {
      const modelName =
        typeof step.model === 'string' && step.model.trim().length > 0
          ? step.model.trim()
          : 'unknown';
      let modelBucket = modelMap.get(modelName);
      if (!modelBucket) {
        modelBucket = {
          sessionIds: new Set(),
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
        };
        modelMap.set(modelName, modelBucket);
      }
      modelBucket.sessionIds.add(session.id);
      modelBucket.turns += 1;
      modelBucket.input_tokens += step.input_tokens || 0;
      modelBucket.cache_read_tokens += step.cache_read_tokens || 0;
      modelBucket.output_tokens += step.output_tokens || 0;
    }
  }

  const byModel = {};
  for (const modelName of [...modelMap.keys()].sort((a, b) => a.localeCompare(b))) {
    const raw = modelMap.get(modelName);
    byModel[modelName] = finalizeBucket({
      sessions: raw.sessionIds.size,
      turns: raw.turns,
      input_tokens: raw.input_tokens,
      cache_read_tokens: raw.cache_read_tokens,
      output_tokens: raw.output_tokens,
    });
  }

  const byDay = {};
  for (const dayKey of [...dayMap.keys()].sort((a, b) => a.localeCompare(b))) {
    byDay[dayKey] = finalizeBucket(dayMap.get(dayKey));
  }

  return {
    totals: finalizeBucket(totalBucket),
    by_model: byModel,
    by_day: byDay,
  };
}

function roundTo(value, decimals) {
  const rounded = Number(value.toFixed(decimals));
  return rounded === 0 ? 0 : rounded;
}

export function evaluateAlerts(
  sessions,
  { maxTokens = DEFAULT_MAX_TOKENS, budgets = null, explicitMaxTokens = false } = {},
) {
  const effectiveMaxTokens =
    explicitMaxTokens || !budgets || typeof budgets.globalMaxTokens !== 'number'
      ? maxTokens
      : budgets.globalMaxTokens;

  const threshold = Number(effectiveMaxTokens);
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError(`Invalid maxTokens threshold: ${effectiveMaxTokens}`);
  }

  const alerts = sessions
    .filter((session) => session.total_tokens > threshold)
    .sort((a, b) => {
      const diff = b.total_tokens - a.total_tokens;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    })
    .map((session) => ({
      id: session.id,
      session_id: session.id,
      rule: 'max_tokens',
      severity: 'warning',
      threshold,
      total_tokens: session.total_tokens,
      excess_tokens: session.total_tokens - threshold,
      turns: session.turns,
      models: Array.isArray(session.models) ? [...session.models] : [],
      created_at: session.created_at,
      message: `Session ${session.id} exceeded max_tokens threshold (${session.total_tokens} > ${threshold})`,
    }));

  if (budgets && typeof budgets === 'object') {
    if (typeof budgets.globalMaxCostUsd === 'number') {
      const costThreshold = budgets.globalMaxCostUsd;
      const costAlerts = sessions
        .map((session) => ({ session, costUsd: estimateSessionCostUsd(session) }))
        .filter(({ costUsd }) => costUsd > costThreshold)
        .sort((a, b) => {
          const diff = b.costUsd - a.costUsd;
          return diff !== 0 ? diff : a.session.id.localeCompare(b.session.id);
        })
        .map(({ session, costUsd }) => ({
          id: session.id,
          session_id: session.id,
          rule: 'global_max_cost_usd',
          severity: 'warning',
          threshold: costThreshold,
          cost_usd: costUsd,
          excess_cost_usd: roundTo(costUsd - costThreshold, 6),
          total_tokens: session.total_tokens,
          turns: session.turns,
          models: Array.isArray(session.models) ? [...session.models] : [],
          created_at: session.created_at,
          message: `Session ${session.id} exceeded globalMaxCostUsd threshold ($${costUsd} > $${costThreshold})`,
        }));
      alerts.push(...costAlerts);
    }

    if (budgets.perModel && typeof budgets.perModel === 'object') {
      const modelNames = Object.keys(budgets.perModel).sort((a, b) => a.localeCompare(b));
      for (const modelName of modelNames) {
        const limits = budgets.perModel[modelName];
        if (!limits || typeof limits !== 'object') {
          continue;
        }

        const modelMatches = [];
        for (const session of sessions) {
          const usageMap = getSessionModelUsage(session);
          const usage = usageMap.get(modelName);
          if (usage) {
            modelMatches.push({ session, usage });
          }
        }

        if (typeof limits.maxTokens === 'number') {
          const modelTokenLimit = limits.maxTokens;
          const tokenAlerts = modelMatches
            .filter(({ usage }) => usage.total_tokens > modelTokenLimit)
            .sort((a, b) => {
              const diff = b.usage.total_tokens - a.usage.total_tokens;
              return diff !== 0 ? diff : a.session.id.localeCompare(b.session.id);
            })
            .map(({ session, usage }) => ({
              id: session.id,
              session_id: session.id,
              rule: 'model_max_tokens',
              model: modelName,
              severity: 'warning',
              threshold: modelTokenLimit,
              model_tokens: usage.total_tokens,
              excess_tokens: usage.total_tokens - modelTokenLimit,
              total_tokens: session.total_tokens,
              turns: session.turns,
              models: Array.isArray(session.models) ? [...session.models] : [],
              created_at: session.created_at,
              message: `Session ${session.id} exceeded ${modelName} maxTokens threshold (${usage.total_tokens} > ${modelTokenLimit})`,
            }));
          alerts.push(...tokenAlerts);
        }

        if (typeof limits.maxCostUsd === 'number') {
          const modelCostLimit = limits.maxCostUsd;
          const costAlerts = modelMatches
            .filter(({ usage }) => usage.cost_usd > modelCostLimit)
            .sort((a, b) => {
              const diff = b.usage.cost_usd - a.usage.cost_usd;
              return diff !== 0 ? diff : a.session.id.localeCompare(b.session.id);
            })
            .map(({ session, usage }) => ({
              id: session.id,
              session_id: session.id,
              rule: 'model_max_cost_usd',
              model: modelName,
              severity: 'warning',
              threshold: modelCostLimit,
              model_cost_usd: usage.cost_usd,
              excess_cost_usd: roundTo(usage.cost_usd - modelCostLimit, 6),
              cost_usd: estimateSessionCostUsd(session),
              total_tokens: session.total_tokens,
              turns: session.turns,
              models: Array.isArray(session.models) ? [...session.models] : [],
              created_at: session.created_at,
              message: `Session ${session.id} exceeded ${modelName} maxCostUsd threshold ($${usage.cost_usd} > $${modelCostLimit})`,
            }));
          alerts.push(...costAlerts);
        }
      }
    }
  }

  return { alerts };
}

function computePctChange(aVal, bVal) {
  if (bVal === 0) {
    return aVal === 0 ? 0 : null;
  }
  return roundTo(((aVal - bVal) / bVal) * 100, 2);
}

export function compareSessions(sessionA, sessionB) {
  const a = toSessionSummary(sessionA);
  const b = toSessionSummary(sessionB);

  const delta = {
    input_tokens: a.input_tokens - b.input_tokens,
    cache_read_tokens: a.cache_read_tokens - b.cache_read_tokens,
    output_tokens: a.output_tokens - b.output_tokens,
    total_tokens: a.total_tokens - b.total_tokens,
    turns: a.turns - b.turns,
    cache_hit_ratio: roundTo(a.cache_hit_ratio - b.cache_hit_ratio, 4),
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

const CSV_HEADERS = [
  'id',
  'turns',
  'input_tokens',
  'cache_read_tokens',
  'output_tokens',
  'total_tokens',
  'cache_hit_ratio',
  'models',
  'skipped_lines',
  'duration_sec',
  'created_at',
];

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function formatSessionsCsv(sessions) {
  const lines = [CSV_HEADERS.join(',')];
  for (const session of sessions) {
    const modelsValue = Array.isArray(session.models) ? session.models.join(';') : '';
    const row = [
      session.id,
      session.turns,
      session.input_tokens,
      session.cache_read_tokens,
      session.output_tokens,
      session.total_tokens,
      session.cache_hit_ratio,
      modelsValue,
      session.skipped_lines,
      session.duration_sec,
      session.created_at ?? '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

function renderTable(headers, rows) {
  const widths = headers.map((header, index) => {
    let maxLen = header.length;
    for (const row of rows) {
      const cell = String(row[index] ?? '');
      if (cell.length > maxLen) {
        maxLen = cell.length;
      }
    }
    return maxLen;
  });

  const formatRow = (cells) =>
    `| ${cells.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join(' | ')} |`;
  const separator = `+-${widths.map((w) => '-'.repeat(w)).join('-+-')}-+`;

  const lines = [separator, formatRow(headers), separator];
  for (const row of rows) {
    lines.push(formatRow(row));
  }
  lines.push(separator);
  return lines.join('\n');
}

export function formatSummaryTable(summary) {
  const sections = [];

  const t = summary.totals;
  sections.push('TOTALS');
  sections.push(
    renderTable(
      ['Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total Tokens', 'Cache Hit'],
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
  sections.push('\nBY MODEL');
  sections.push(
    renderTable(
      ['Model', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total Tokens', 'Cache Hit'],
      modelEntries.length > 0
        ? modelEntries.map(([model, b]) => [
            model,
            b.sessions,
            b.turns,
            b.input_tokens,
            b.cache_read_tokens,
            b.output_tokens,
            b.total_tokens,
            `${(b.cache_hit_ratio * 100).toFixed(2)}%`,
          ])
        : [['(none)', 0, 0, 0, 0, 0, 0, '0.00%']],
    ),
  );

  const dayEntries = Object.entries(summary.by_day);
  sections.push('\nBY DAY');
  sections.push(
    renderTable(
      ['Day', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total Tokens', 'Cache Hit'],
      dayEntries.length > 0
        ? dayEntries.map(([day, b]) => [
            day,
            b.sessions,
            b.turns,
            b.input_tokens,
            b.cache_read_tokens,
            b.output_tokens,
            b.total_tokens,
            `${(b.cache_hit_ratio * 100).toFixed(2)}%`,
          ])
        : [['(none)', 0, 0, 0, 0, 0, 0, '0.00%']],
    ),
  );

  return sections.join('\n');
}
