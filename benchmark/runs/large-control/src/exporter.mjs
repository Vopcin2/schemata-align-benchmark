const CSV_COLUMNS = [
  'id',
  'model',
  'models',
  'startedAt',
  'endedAt',
  'durationMs',
  'stepCount',
  'turnCount',
  'toolCallCount',
  'inputTokens',
  'cacheReadTokens',
  'outputTokens',
  'totalTokens',
  'cacheHitRate',
  'costUsd',
  'cacheSavingsUsd',
  'corruptedLines',
  'promptPreview',
];

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = Array.isArray(value) ? value.join('|') : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function exportSessionsCsv(sessions) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const session of sessions) {
    const row = CSV_COLUMNS.map((col) => escapeCsvCell(session[col]));
    lines.push(row.join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function exportTelemetryJson({ analytics, alerts, sessions }) {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totals: analytics.totals,
      by_model: analytics.by_model,
      by_day: analytics.by_day,
      cache_distribution: analytics.cache_distribution,
      alerts,
      sessions,
    },
    null,
    2,
  );
}

function escapeMdCell(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatInt(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

function formatUsd(value) {
  return `$${(Number(value) || 0).toFixed(4)}`;
}

function formatPct(ratio) {
  return `${((Number(ratio) || 0) * 100).toFixed(1)}%`;
}

function formatSignedInt(value) {
  const num = Math.round(Number(value) || 0);
  return `${num > 0 ? '+' : ''}${num.toLocaleString('en-US')}`;
}

function formatSignedUsd(value) {
  const num = Number(value) || 0;
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toFixed(4)}`;
}

function formatSignedRatioPct(value) {
  const pct = (Number(value) || 0) * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)} pp`;
}

function formatPctChange(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return 'N/A';
  const num = Number(pct);
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
}

export function exportTelemetryMarkdown({ analytics, alerts = [], sessions = [] }) {
  const t = analytics.totals;
  const lines = [
    '# Antigravity Telemetry Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Global Totals',
    '',
    '| Metric | Value |',
    '| :--- | ---: |',
    `| Sessions | ${formatInt(t.sessions)} (${formatInt(t.activeSessions)} active) |`,
    `| Turns / Steps | ${formatInt(t.turns)} / ${formatInt(t.steps)} |`,
    `| Tool Calls | ${formatInt(t.toolCalls)} |`,
    `| Corrupted Lines | ${formatInt(t.corruptedLines)} |`,
    `| Input Tokens | ${formatInt(t.inputTokens)} |`,
    `| Cache Read Tokens | ${formatInt(t.cacheReadTokens)} |`,
    `| Output Tokens | ${formatInt(t.outputTokens)} |`,
    `| Total Tokens | ${formatInt(t.totalTokens)} |`,
    `| Cache Hit Rate | ${formatPct(t.cacheHitRate)} |`,
    `| Cache Savings (USD) | ${formatUsd(t.cacheSavingsUsd)} |`,
    `| Estimated Cost (USD) | ${formatUsd(t.costUsd)} |`,
    '',
    '## Model Breakdown',
    '',
    '| Model | Sessions | Turns | Input | Cache Read | Output | Total Tokens | Cache Hit % | Cost (USD) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  if (!analytics.by_model || analytics.by_model.length === 0) {
    lines.push('| *(none)* | 0 | 0 | 0 | 0 | 0 | 0 | 0.0% | $0.0000 |');
  } else {
    for (const row of analytics.by_model) {
      lines.push(
        `| ${escapeMdCell(row.model)} | ${formatInt(row.sessions)} | ${formatInt(row.turns)} | ${formatInt(row.inputTokens)} | ${formatInt(row.cacheReadTokens)} | ${formatInt(row.outputTokens)} | ${formatInt(row.totalTokens)} | ${formatPct(row.cacheHitRate)} | ${formatUsd(row.costUsd)} |`,
      );
    }
  }

  lines.push(
    '',
    '## Sessions Summary',
    '',
    '| Session ID | Model(s) | Turns | Input | Cache Read | Output | Total Tokens | Cache Hit % | Cost (USD) | Started |',
    '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
  );

  if (sessions.length === 0) {
    lines.push('| *(none)* | — | 0 | 0 | 0 | 0 | 0 | 0.0% | $0.0000 | — |');
  } else {
    for (const s of sessions) {
      const modelsText =
        Array.isArray(s.models) && s.models.length > 0 ? s.models.join(', ') : s.model || 'unknown';
      lines.push(
        `| ${escapeMdCell(s.id)} | ${escapeMdCell(modelsText)} | ${formatInt(s.turnCount)} | ${formatInt(s.inputTokens)} | ${formatInt(s.cacheReadTokens)} | ${formatInt(s.outputTokens)} | ${formatInt(s.totalTokens)} | ${formatPct(s.cacheHitRate)} | ${formatUsd(s.costUsd)} | ${escapeMdCell(s.startedAt || '—')} |`,
      );
    }
  }

  if (Array.isArray(alerts) && alerts.length > 0) {
    lines.push('', '## Active Budget Alerts', '');
    for (const alert of alerts) {
      lines.push(`- **[${String(alert.severity || 'warning').toUpperCase()}]** ${alert.message}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function exportGroupComparisonMarkdown({ groups, deltas }) {
  const [groupA, groupB] = groups;
  const lines = [
    '# A/B Group Telemetry Comparison',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Group Summary',
    '',
    '| Group | Sessions | Turns | Input Tokens | Cache Read Tokens | Output Tokens | Total Tokens | Cache Hit Ratio | Cost (USD) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const g of groups) {
    lines.push(
      `| ${escapeMdCell(g.name)} | ${formatInt(g.sessions_count)} | ${formatInt(g.turns)} | ${formatInt(g.input_tokens)} | ${formatInt(g.cache_read_tokens)} | ${formatInt(g.output_tokens)} | ${formatInt(g.total_tokens)} | ${formatPct(g.cache_hit_ratio)} | ${formatUsd(g.cost_usd)} |`,
    );
  }

  lines.push(
    '',
    `## Deltas (${escapeMdCell(groupB.name)} vs ${escapeMdCell(groupA.name)})`,
    '',
    `| Metric | ${escapeMdCell(groupA.name)} | ${escapeMdCell(groupB.name)} | Diff | % Change |`,
    '| :--- | ---: | ---: | ---: | ---: |',
    `| Sessions | ${formatInt(groupA.sessions_count)} | ${formatInt(groupB.sessions_count)} | ${formatSignedInt(deltas.sessions_count.diff)} | ${formatPctChange(deltas.sessions_count.pct_change)} |`,
    `| Turns | ${formatInt(groupA.turns)} | ${formatInt(groupB.turns)} | ${formatSignedInt(deltas.turns.diff)} | ${formatPctChange(deltas.turns.pct_change)} |`,
    `| Input Tokens | ${formatInt(groupA.input_tokens)} | ${formatInt(groupB.input_tokens)} | ${formatSignedInt(deltas.input_tokens.diff)} | ${formatPctChange(deltas.input_tokens.pct_change)} |`,
    `| Cache Read Tokens | ${formatInt(groupA.cache_read_tokens)} | ${formatInt(groupB.cache_read_tokens)} | ${formatSignedInt(deltas.cache_read_tokens.diff)} | ${formatPctChange(deltas.cache_read_tokens.pct_change)} |`,
    `| Output Tokens | ${formatInt(groupA.output_tokens)} | ${formatInt(groupB.output_tokens)} | ${formatSignedInt(deltas.output_tokens.diff)} | ${formatPctChange(deltas.output_tokens.pct_change)} |`,
    `| Total Tokens | ${formatInt(groupA.total_tokens)} | ${formatInt(groupB.total_tokens)} | ${formatSignedInt(deltas.total_tokens.diff)} | ${formatPctChange(deltas.total_tokens.pct_change)} |`,
    `| Cost (USD) | ${formatUsd(groupA.cost_usd)} | ${formatUsd(groupB.cost_usd)} | ${formatSignedUsd(deltas.cost_usd.diff)} | ${formatPctChange(deltas.cost_usd.pct_change)} |`,
    `| Cache Hit Ratio | ${formatPct(groupA.cache_hit_ratio)} | ${formatPct(groupB.cache_hit_ratio)} | ${formatSignedRatioPct(deltas.cache_hit_ratio.diff)} | ${formatPctChange(deltas.cache_hit_ratio.pct_change)} |`,
    '',
    '## Group Sessions',
    '',
  );

  for (const g of groups) {
    const idsText = g.sessionIds.length > 0 ? g.sessionIds.join(', ') : '(none)';
    lines.push(`- **${escapeMdCell(g.name)}**: ${escapeMdCell(idsText)}`);
  }

  lines.push('');
  return lines.join('\n');
}
