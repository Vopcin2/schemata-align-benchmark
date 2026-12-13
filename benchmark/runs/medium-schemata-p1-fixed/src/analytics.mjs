import { computeCacheHitRatio } from './parser.mjs';

export const ALLOWED_SORT_FIELDS = new Set([
  'total_tokens',
  'input_tokens',
  'output_tokens',
  'turns',
  'duration_sec'
]);

function createBucket() {
  return {
    sessions: 0,
    turns: 0,
    input_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    cache_hit_ratio: 0
  };
}

function finalizeBucket(bucket, sessionSet) {
  return {
    sessions: sessionSet ? sessionSet.size : bucket.sessions,
    turns: bucket.turns,
    input_tokens: bucket.input_tokens,
    cache_read_tokens: bucket.cache_read_tokens,
    output_tokens: bucket.output_tokens,
    total_tokens: bucket.total_tokens,
    cache_hit_ratio: computeCacheHitRatio(bucket.input_tokens, bucket.cache_read_tokens)
  };
}

/**
 * Build aggregate telemetry summary across all indexed sessions.
 * @param {Array<object>} sessions
 */
export function buildSummary(sessions) {
  const totals = createBucket();
  totals.sessions = sessions.length;

  const modelBuckets = new Map();
  const modelSessions = new Map();
  const dayBuckets = new Map();

  for (const session of sessions) {
    totals.turns += session.turns || 0;
    totals.input_tokens += session.input_tokens || 0;
    totals.cache_read_tokens += session.cache_read_tokens || 0;
    totals.output_tokens += session.output_tokens || 0;
    totals.total_tokens += session.total_tokens || 0;

    if (typeof session.created_at === 'string' && session.created_at.length >= 10) {
      const day = session.created_at.slice(0, 10);
      if (!dayBuckets.has(day)) {
        dayBuckets.set(day, createBucket());
      }
      const db = dayBuckets.get(day);
      db.sessions += 1;
      db.turns += session.turns || 0;
      db.input_tokens += session.input_tokens || 0;
      db.cache_read_tokens += session.cache_read_tokens || 0;
      db.output_tokens += session.output_tokens || 0;
      db.total_tokens += session.total_tokens || 0;
    }

    const steps = Array.isArray(session.steps) ? session.steps : [];
    for (const step of steps) {
      const modelName =
        typeof step.model === 'string' && step.model.trim().length > 0
          ? step.model.trim()
          : 'unknown';
      if (!modelBuckets.has(modelName)) {
        modelBuckets.set(modelName, createBucket());
        modelSessions.set(modelName, new Set());
      }
      const mb = modelBuckets.get(modelName);
      mb.turns += 1;
      mb.input_tokens += step.input_tokens || 0;
      mb.cache_read_tokens += step.cache_read_tokens || 0;
      mb.output_tokens += step.output_tokens || 0;
      mb.total_tokens +=
        (step.input_tokens || 0) + (step.cache_read_tokens || 0) + (step.output_tokens || 0);
      modelSessions.get(modelName).add(session.id);
    }
  }

  const byModel = {};
  for (const modelName of Array.from(modelBuckets.keys()).sort()) {
    byModel[modelName] = finalizeBucket(modelBuckets.get(modelName), modelSessions.get(modelName));
  }

  const byDay = {};
  for (const day of Array.from(dayBuckets.keys()).sort()) {
    byDay[day] = finalizeBucket(dayBuckets.get(day));
  }

  return {
    totals: finalizeBucket(totals),
    by_model: byModel,
    by_day: byDay
  };
}

function renderTable(headers, rows) {
  const widths = headers.map((header, idx) => {
    const cellMax = rows.reduce((max, row) => Math.max(max, String(row[idx]).length), 0);
    return Math.max(header.length, cellMax);
  });

  const formatRow = (cols) =>
    cols.map((col, idx) => String(col).padEnd(widths[idx])).join(' | ');
  const separator = widths.map((w) => '-'.repeat(w)).join('-+-');

  return [formatRow(headers), separator, ...rows.map(formatRow)].join('\n');
}

/**
 * Format summary object into readable plain-text tables.
 * @param {{ totals: object, by_model: object, by_day: object }} summary
 */
export function formatSummaryTable(summary) {
  const lines = [];
  const t = summary.totals;

  lines.push('TOTALS');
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
          `${(t.cache_hit_ratio * 100).toFixed(1)}%`
        ]
      ]
    )
  );

  lines.push('');
  lines.push('BY MODEL');
  const modelRows = Object.entries(summary.by_model).map(([model, m]) => [
    model,
    m.sessions,
    m.turns,
    m.input_tokens,
    m.cache_read_tokens,
    m.output_tokens,
    m.total_tokens,
    `${(m.cache_hit_ratio * 100).toFixed(1)}%`
  ]);
  lines.push(
    renderTable(
      ['Model', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit'],
      modelRows.length > 0 ? modelRows : [['(none)', 0, 0, 0, 0, 0, 0, '0.0%']]
    )
  );

  lines.push('');
  lines.push('BY DAY');
  const dayRows = Object.entries(summary.by_day).map(([day, d]) => [
    day,
    d.sessions,
    d.turns,
    d.input_tokens,
    d.cache_read_tokens,
    d.output_tokens,
    d.total_tokens,
    `${(d.cache_hit_ratio * 100).toFixed(1)}%`
  ]);
  lines.push(
    renderTable(
      ['Day', 'Sessions', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit'],
      dayRows.length > 0 ? dayRows : [['(none)', 0, 0, 0, 0, 0, 0, '0.0%']]
    )
  );

  return lines.join('\n');
}

/**
 * Evaluate threshold alerts for sessions exceeding maxTokens.
 * @param {Array<object>} sessions
 * @param {{ maxTokens?: number }} options
 */
export function evaluateAlerts(sessions, { maxTokens = 150000 } = {}) {
  const threshold = Number(maxTokens);
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new Error(`Invalid maxTokens threshold: ${maxTokens}`);
  }

  const alerts = sessions
    .filter((session) => (session.total_tokens || 0) > threshold)
    .sort((a, b) => b.total_tokens - a.total_tokens || a.id.localeCompare(b.id))
    .map((session) => ({
      id: session.id,
      session_id: session.id,
      total_tokens: session.total_tokens,
      threshold,
      excess_tokens: session.total_tokens - threshold,
      turns: session.turns,
      models: session.models,
      created_at: session.created_at,
      severity: session.total_tokens >= threshold * 2 ? 'critical' : 'warning',
      message: `Session ${session.id} exceeded token threshold (${session.total_tokens} > ${threshold})`
    }));

  return { alerts };
}

/**
 * Filter and sort session summaries according to query parameters.
 * @param {Array<object>} summaries
 * @param {{ model?: string, minTokens?: number|string, sort?: string, order?: string }} query
 */
export function querySessions(summaries, { model, minTokens, sort, order } = {}) {
  let list = summaries.slice();

  if (typeof model === 'string' && model.trim().length > 0) {
    const needle = model.trim();
    list = list.filter((session) => Array.isArray(session.models) && session.models.includes(needle));
  }

  if (minTokens !== undefined && minTokens !== null && String(minTokens).trim() !== '') {
    const minVal = Number(minTokens);
    if (!Number.isFinite(minVal)) {
      throw new Error(`Invalid minTokens query parameter: ${minTokens}`);
    }
    list = list.filter((session) => (session.total_tokens || 0) >= minVal);
  }

  if (sort !== undefined && sort !== null && String(sort).trim() !== '') {
    const sortKey = String(sort).trim();
    if (!ALLOWED_SORT_FIELDS.has(sortKey)) {
      throw new Error(
        `Invalid sort field: ${sortKey}. Allowed: ${Array.from(ALLOWED_SORT_FIELDS).join(', ')}`
      );
    }
    const direction = order === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const diff = ((a[sortKey] || 0) - (b[sortKey] || 0)) * direction;
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
  } else {
    list.sort((a, b) => a.id.localeCompare(b.id));
  }

  return list;
}
