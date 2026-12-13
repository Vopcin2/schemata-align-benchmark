const CSV_HEADERS = [
  'id',
  'day',
  'startedAt',
  'endedAt',
  'model',
  'models',
  'stepCount',
  'turnCount',
  'toolCallCount',
  'inputTokens',
  'cacheReadTokens',
  'outputTokens',
  'totalTokens',
  'cacheHitRate',
  'totalCostUsd',
  'cacheSavingsUsd',
  'corruptedLines',
  'prompt',
];

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize sessions list to RFC-4180 CSV with header row.
 */
export function exportSessionsCsv(sessions) {
  const rows = [CSV_HEADERS.join(',')];
  for (const s of sessions || []) {
    const values = [
      s.id,
      s.day,
      s.startedAt || '',
      s.endedAt || '',
      s.model || '',
      Array.isArray(s.models) ? s.models.join('|') : '',
      s.stepCount ?? 0,
      s.turnCount ?? 0,
      s.toolCallCount ?? 0,
      s.inputTokens ?? 0,
      s.cacheReadTokens ?? 0,
      s.outputTokens ?? 0,
      s.totalTokens ?? 0,
      s.cacheHitRate ?? 0,
      s.totalCostUsd ?? 0,
      s.cacheSavingsUsd ?? 0,
      s.corruptedLines ?? 0,
      s.prompt || '',
    ];
    rows.push(values.map(escapeCsvCell).join(','));
  }
  return `${rows.join('\n')}\n`;
}

/**
 * Serialize telemetry dataset as formatted JSON string.
 */
export function exportTelemetryJson({ sessions, analytics, alerts, budgets }) {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      sessions: sessions || [],
      analytics: analytics || null,
      alerts: alerts || [],
      budgets: budgets || null,
    },
    null,
    2
  );
}

function escapeMdCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function fmtInt(value) {
  return (Number(value) || 0).toLocaleString('en-US');
}

function fmtUsd(value) {
  return `$${(Number(value) || 0).toFixed(4)}`;
}

function fmtPctRatio(ratio) {
  return `${((Number(ratio) || 0) * 100).toFixed(1)}%`;
}

function fmtSignedInt(value) {
  const n = Number(value) || 0;
  return `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`;
}

function fmtSignedUsd(value) {
  const n = Number(value) || 0;
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toFixed(4)}`;
}

function fmtSignedRatioPts(value) {
  const pts = (Number(value) || 0) * 100;
  return `${pts > 0 ? '+' : ''}${pts.toFixed(1)} pp`;
}

function fmtPctChange(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return 'N/A';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

/**
 * Serialize telemetry dataset as a structured Markdown report.
 */
export function exportTelemetryMarkdown({ sessions, analytics, alerts }) {
  const totals = analytics?.totals || {
    sessions: (sessions || []).length,
    steps: 0,
    turns: 0,
    toolCalls: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    totalCostUsd: 0,
    cacheSavingsUsd: 0,
  };
  const byModel = Array.isArray(analytics?.by_model) ? analytics.by_model : [];
  const sessionList = Array.isArray(sessions) ? sessions : [];
  const alertList = Array.isArray(alerts) ? alerts : [];

  const lines = [
    '# Antigravity Telemetry Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Global Totals',
    '',
    '| Metric | Value |',
    '| --- | ---: |',
    `| Sessions | ${fmtInt(totals.sessions)} |`,
    `| Turns | ${fmtInt(totals.turns)} |`,
    `| Steps | ${fmtInt(totals.steps)} |`,
    `| Input Tokens | ${fmtInt(totals.inputTokens)} |`,
    `| Cache Read Tokens | ${fmtInt(totals.cacheReadTokens)} |`,
    `| Output Tokens | ${fmtInt(totals.outputTokens)} |`,
    `| Total Tokens | ${fmtInt(totals.totalTokens)} |`,
    `| Cache Hit Ratio | ${fmtPctRatio(totals.cacheHitRate)} |`,
    `| Estimated Cost (USD) | ${fmtUsd(totals.totalCostUsd)} |`,
    `| Cache Savings (USD) | ${fmtUsd(totals.cacheSavingsUsd)} |`,
    '',
    '## Per-Model Breakdown',
    '',
  ];

  if (byModel.length === 0) {
    lines.push('_No model usage recorded._', '');
  } else {
    lines.push(
      '| Model | Sessions | Turns | Input Tokens | Cache Read | Output Tokens | Total Tokens | Cache Hit % | Cost (USD) |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
    );
    for (const m of byModel) {
      lines.push(
        `| ${escapeMdCell(m.model)} | ${fmtInt(m.sessions)} | ${fmtInt(m.turns)} | ${fmtInt(m.inputTokens)} | ${fmtInt(m.cacheReadTokens)} | ${fmtInt(m.outputTokens)} | ${fmtInt(m.totalTokens)} | ${fmtPctRatio(m.cacheHitRate)} | ${fmtUsd(m.totalCostUsd)} |`
      );
    }
    lines.push('');
  }

  lines.push('## Sessions', '');
  if (sessionList.length === 0) {
    lines.push('_No sessions matched._', '');
  } else {
    lines.push(
      '| Session ID | Started | Model | Turns | Input | Cache Read | Output | Total Tokens | Cache Hit % | Cost (USD) |',
      '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
    );
    for (const s of sessionList) {
      lines.push(
        `| ${escapeMdCell(s.id)} | ${escapeMdCell(s.startedAt || '--')} | ${escapeMdCell(s.model || 'unknown')} | ${fmtInt(s.turnCount)} | ${fmtInt(s.inputTokens)} | ${fmtInt(s.cacheReadTokens)} | ${fmtInt(s.outputTokens)} | ${fmtInt(s.totalTokens)} | ${fmtPctRatio(s.cacheHitRate)} | ${fmtUsd(s.totalCostUsd)} |`
      );
    }
    lines.push('');
  }

  if (alertList.length > 0) {
    lines.push('## Active Budget Alerts', '');
    for (const a of alertList) {
      lines.push(`- **[${String(a.severity || 'warning').toUpperCase()}]** \`${escapeMdCell(a.id)}\`: ${escapeMdCell(a.message)}`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}`;
}

/**
 * Serialize an A/B group comparison result as a Markdown report.
 */
export function exportComparisonMarkdown(comparison) {
  const groups = Array.isArray(comparison?.groups) ? comparison.groups : [];
  const deltas = comparison?.deltas || {};
  const base = groups[0];
  const target = groups[1];

  const lines = [
    '# A/B Group Comparison Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Group Summary',
    '',
    '| Group | Sessions | Turns | Input Tokens | Cache Read | Output Tokens | Total Tokens | Cache Hit % | Cost (USD) | Session IDs |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];

  for (const g of groups) {
    lines.push(
      `| ${escapeMdCell(g.name)} | ${fmtInt(g.sessions_count)} | ${fmtInt(g.turns)} | ${fmtInt(g.input_tokens)} | ${fmtInt(g.cache_read_tokens)} | ${fmtInt(g.output_tokens)} | ${fmtInt(g.total_tokens)} | ${fmtPctRatio(g.cache_hit_ratio)} | ${fmtUsd(g.cost_usd)} | ${escapeMdCell((g.sessionIds || []).join(', '))} |`
    );
  }

  lines.push('');

  if (base && target) {
    lines.push(
      `## Deltas (${escapeMdCell(target.name)} vs ${escapeMdCell(base.name)})`,
      '',
      `| Metric | ${escapeMdCell(base.name)} | ${escapeMdCell(target.name)} | Diff | % Change |`,
      '| --- | ---: | ---: | ---: | ---: |'
    );

    const rows = [
      ['sessions_count', fmtInt(base.sessions_count), fmtInt(target.sessions_count), fmtSignedInt(deltas.sessions_count?.diff), fmtPctChange(deltas.sessions_count?.pct_change)],
      ['turns', fmtInt(base.turns), fmtInt(target.turns), fmtSignedInt(deltas.turns?.diff), fmtPctChange(deltas.turns?.pct_change)],
      ['input_tokens', fmtInt(base.input_tokens), fmtInt(target.input_tokens), fmtSignedInt(deltas.input_tokens?.diff), fmtPctChange(deltas.input_tokens?.pct_change)],
      ['cache_read_tokens', fmtInt(base.cache_read_tokens), fmtInt(target.cache_read_tokens), fmtSignedInt(deltas.cache_read_tokens?.diff), fmtPctChange(deltas.cache_read_tokens?.pct_change)],
      ['output_tokens', fmtInt(base.output_tokens), fmtInt(target.output_tokens), fmtSignedInt(deltas.output_tokens?.diff), fmtPctChange(deltas.output_tokens?.pct_change)],
      ['total_tokens', fmtInt(base.total_tokens), fmtInt(target.total_tokens), fmtSignedInt(deltas.total_tokens?.diff), fmtPctChange(deltas.total_tokens?.pct_change)],
      ['cost_usd', fmtUsd(base.cost_usd), fmtUsd(target.cost_usd), fmtSignedUsd(deltas.cost_usd?.diff), fmtPctChange(deltas.cost_usd?.pct_change)],
      ['cache_hit_ratio', fmtPctRatio(base.cache_hit_ratio), fmtPctRatio(target.cache_hit_ratio), fmtSignedRatioPts(deltas.cache_hit_ratio?.diff), fmtPctChange(deltas.cache_hit_ratio?.pct_change)],
    ];

    for (const [metric, aVal, bVal, diffVal, pctVal] of rows) {
      lines.push(`| ${metric} | ${aVal} | ${bVal} | ${diffVal} | ${pctVal} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}`;
}
