import { computeCacheHitRate } from './parser.mjs';
import { roundUsd } from './pricing.mjs';

export function summarizeSession(session) {
  const { steps, ...summary } = session;
  return summary;
}

export function computeAnalytics(sessions = []) {
  const totals = {
    sessions: sessions.length,
    non_empty_sessions: 0,
    steps: 0,
    turns: 0,
    tool_calls: 0,
    corrupted_lines: 0,
    truncated_steps: 0,
    input_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    cache_hit_rate: 0,
    estimated_cost_usd: 0
  };

  const modelMap = new Map();
  const dayMap = new Map();

  const bucketCounts = {
    '0-25%': 0,
    '25-50%': 0,
    '50-75%': 0,
    '75-100%': 0
  };

  for (const session of sessions) {
    if (session.step_count > 0) totals.non_empty_sessions += 1;
    totals.steps += session.step_count || 0;
    totals.turns += session.turn_count || 0;
    totals.tool_calls += session.tool_call_count || 0;
    totals.corrupted_lines += session.corrupted_lines || 0;
    totals.truncated_steps += session.truncated_steps || 0;
    totals.input_tokens += session.input_tokens || 0;
    totals.cache_read_tokens += session.cache_read_tokens || 0;
    totals.output_tokens += session.output_tokens || 0;
    totals.total_tokens += session.total_tokens || 0;
    totals.estimated_cost_usd = roundUsd(totals.estimated_cost_usd + (session.estimated_cost_usd || 0));

    // Cache hit rate bucket (count non-empty sessions with prompt tokens)
    if ((session.input_tokens || 0) + (session.cache_read_tokens || 0) > 0) {
      const rate = session.cache_hit_rate || 0;
      if (rate < 0.25) bucketCounts['0-25%'] += 1;
      else if (rate < 0.5) bucketCounts['25-50%'] += 1;
      else if (rate < 0.75) bucketCounts['50-75%'] += 1;
      else bucketCounts['75-100%'] += 1;
    }

    // Attribute per-model totals accurately even for multi-model sessions
    const breakdownEntries = Object.values(session.model_breakdown || {});
    for (const mb of breakdownEntries) {
      let row = modelMap.get(mb.model);
      if (!row) {
        row = {
          model: mb.model,
          sessions: 0,
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cache_hit_rate: 0,
          estimated_cost_usd: 0
        };
        modelMap.set(mb.model, row);
      }
      row.sessions += 1;
      row.turns += mb.turns || 0;
      row.input_tokens += mb.input_tokens || 0;
      row.cache_read_tokens += mb.cache_read_tokens || 0;
      row.output_tokens += mb.output_tokens || 0;
      row.total_tokens += mb.total_tokens || 0;
      row.estimated_cost_usd = roundUsd(row.estimated_cost_usd + (mb.estimated_cost_usd || 0));
      row.cache_hit_rate = computeCacheHitRate(row.input_tokens, row.cache_read_tokens);
    }

    // By-day rollup using session start date (UTC YYYY-MM-DD)
    const dayKey = typeof session.started_at === 'string' && session.started_at.length >= 10
      ? session.started_at.slice(0, 10)
      : 'unknown';
    let dayRow = dayMap.get(dayKey);
    if (!dayRow) {
      dayRow = {
        day: dayKey,
        sessions: 0,
        turns: 0,
        input_tokens: 0,
        cache_read_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        cache_hit_rate: 0,
        estimated_cost_usd: 0
      };
      dayMap.set(dayKey, dayRow);
    }
    dayRow.sessions += 1;
    dayRow.turns += session.turn_count || 0;
    dayRow.input_tokens += session.input_tokens || 0;
    dayRow.cache_read_tokens += session.cache_read_tokens || 0;
    dayRow.output_tokens += session.output_tokens || 0;
    dayRow.total_tokens += session.total_tokens || 0;
    dayRow.estimated_cost_usd = roundUsd(dayRow.estimated_cost_usd + (session.estimated_cost_usd || 0));
    dayRow.cache_hit_rate = computeCacheHitRate(dayRow.input_tokens, dayRow.cache_read_tokens);
  }

  totals.cache_hit_rate = computeCacheHitRate(totals.input_tokens, totals.cache_read_tokens);

  const by_model = Array.from(modelMap.values()).sort(
    (a, b) => b.total_tokens - a.total_tokens || a.model.localeCompare(b.model)
  );

  const by_day = Array.from(dayMap.values()).sort((a, b) => {
    if (a.day === 'unknown') return 1;
    if (b.day === 'unknown') return -1;
    return a.day.localeCompare(b.day);
  });

  const cache_distribution = {
    overall_cache_hit_rate: totals.cache_hit_rate,
    cached_tokens: totals.cache_read_tokens,
    uncached_input_tokens: totals.input_tokens,
    output_tokens: totals.output_tokens,
    buckets: Object.entries(bucketCounts).map(([range, count]) => ({ range, count }))
  };

  return {
    totals,
    by_model,
    by_day,
    cache_distribution
  };
}

const SORT_ACCESSORS = {
  id: (s) => s.id || '',
  model: (s) => s.model || '',
  started_at: (s) => s.started_at || '',
  ended_at: (s) => s.ended_at || '',
  duration_ms: (s) => s.duration_ms || 0,
  step_count: (s) => s.step_count || 0,
  turn_count: (s) => s.turn_count || 0,
  tool_call_count: (s) => s.tool_call_count || 0,
  input_tokens: (s) => s.input_tokens || 0,
  cache_read_tokens: (s) => s.cache_read_tokens || 0,
  output_tokens: (s) => s.output_tokens || 0,
  total_tokens: (s) => s.total_tokens || 0,
  cache_hit_rate: (s) => s.cache_hit_rate || 0,
  estimated_cost_usd: (s) => s.estimated_cost_usd || 0,
  cost: (s) => s.estimated_cost_usd || 0
};

export function filterSessions(sessions = [], query = {}) {
  const modelFilter = typeof query.model === 'string' ? query.model.trim().toLowerCase() : '';
  const searchFilter = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  const minTokensRaw = query.minTokens !== undefined && query.minTokens !== '' ? Number(query.minTokens) : null;
  const minTokens = minTokensRaw !== null && Number.isFinite(minTokensRaw) ? minTokensRaw : null;

  const sortField = typeof query.sort === 'string' && SORT_ACCESSORS[query.sort] ? query.sort : 'started_at';
  const order = typeof query.order === 'string' && query.order.toLowerCase() === 'asc' ? 'asc' : 'desc';

  let list = sessions.map(summarizeSession);

  if (modelFilter && modelFilter !== 'all') {
    list = list.filter((s) => {
      if ((s.model || '').toLowerCase() === modelFilter) return true;
      if (Array.isArray(s.models) && s.models.some((m) => m.toLowerCase() === modelFilter)) return true;
      return false;
    });
  }

  if (minTokens !== null) {
    list = list.filter((s) => (s.total_tokens || 0) >= minTokens);
  }

  if (searchFilter) {
    list = list.filter((s) => {
      const hay = [
        s.id || '',
        s.prompt || '',
        s.model || '',
        Array.isArray(s.models) ? s.models.join(' ') : ''
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(searchFilter);
    });
  }

  const accessor = SORT_ACCESSORS[sortField];
  const dir = order === 'asc' ? 1 : -1;

  list.sort((a, b) => {
    const va = accessor(a);
    const vb = accessor(b);
    let cmp = 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      cmp = va - vb;
    } else {
      cmp = String(va).localeCompare(String(vb));
    }
    if (cmp !== 0) return cmp * dir;
    return String(a.id).localeCompare(String(b.id));
  });

  return list;
}

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatSessionsCsv(sessions = []) {
  const headers = [
    'id',
    'model',
    'models',
    'started_at',
    'ended_at',
    'duration_ms',
    'step_count',
    'turn_count',
    'tool_call_count',
    'input_tokens',
    'cache_read_tokens',
    'output_tokens',
    'total_tokens',
    'cache_hit_rate',
    'estimated_cost_usd',
    'corrupted_lines'
  ];

  const rows = [headers.join(',')];
  for (const s of sessions) {
    const cells = [
      s.id,
      s.model,
      Array.isArray(s.models) ? s.models.join('|') : '',
      s.started_at || '',
      s.ended_at || '',
      s.duration_ms || 0,
      s.step_count || 0,
      s.turn_count || 0,
      s.tool_call_count || 0,
      s.input_tokens || 0,
      s.cache_read_tokens || 0,
      s.output_tokens || 0,
      s.total_tokens || 0,
      s.cache_hit_rate || 0,
      s.estimated_cost_usd || 0,
      s.corrupted_lines || 0
    ].map(escapeCsvCell);
    rows.push(cells.join(','));
  }

  return `${rows.join('\n')}\n`;
}
