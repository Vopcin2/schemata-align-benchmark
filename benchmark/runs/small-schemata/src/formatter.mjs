function formatUsd(value) {
  return `$${value.toFixed(6)}`;
}

function formatRatioPct(ratio) {
  const safe = typeof ratio === 'number' ? ratio : 0;
  return `${(safe * 100).toFixed(2)}%`;
}

function renderGrid(headers, rows, rightAlignIndices = new Set()) {
  const widths = headers.map((h, idx) => Math.max(
    h.length,
    ...rows.map((row) => String(row[idx] ?? '').length),
  ));

  const formatRow = (cols) => cols
    .map((val, idx) => {
      const text = String(val ?? '');
      return rightAlignIndices.has(idx) ? text.padStart(widths[idx]) : text.padEnd(widths[idx]);
    })
    .join(' | ');

  const headerLine = formatRow(headers);
  const dividerLine = widths.map((w) => '-'.repeat(w)).join('-+-');
  const bodyLines = rows.map((row) => formatRow(row));

  return [headerLine, dividerLine, ...bodyLines];
}

function formatByModelSection(byModel) {
  const entries = Object.entries(byModel);
  if (entries.length === 0) {
    return ['By Model:', '(none)'].join('\n');
  }

  const headers = ['Model', 'Turns', 'Input', 'Cache Read', 'Output', 'Total'];
  const rows = entries.map(([model, stats]) => [
    model,
    String(stats.turns),
    String(stats.input_tokens),
    String(stats.cache_read_tokens),
    String(stats.output_tokens),
    String(stats.total_tokens),
  ]);

  const lines = renderGrid(headers, rows, new Set([1, 2, 3, 4, 5]));
  return ['By Model:', ...lines].join('\n');
}

/**
 * Format summary metrics as JSON string.
 *
 * @param {Record<string, unknown>} summary
 * @returns {string}
 */
export function formatJson(summary) {
  return JSON.stringify(summary, null, 2);
}

/**
 * Format single-session summary metrics as a readable plain-text table.
 *
 * @param {Record<string, any>} summary
 * @returns {string}
 */
export function formatTable(summary) {
  const ratio = typeof summary.cache_hit_ratio === 'number' ? summary.cache_hit_ratio : 0;
  const ratioPct = formatRatioPct(ratio);
  const modelsText = Array.isArray(summary.models) && summary.models.length > 0
    ? summary.models.join(', ')
    : '(none)';

  const rows = [
    ['id', String(summary.id)],
    ['turns', String(summary.turns)],
    ['input_tokens', String(summary.input_tokens)],
    ['cache_read_tokens', String(summary.cache_read_tokens)],
    ['output_tokens', String(summary.output_tokens)],
    ['total_tokens', String(summary.total_tokens)],
    ['cache_hit_ratio', `${ratioPct} (${ratio.toFixed(4)})`],
    ['models', modelsText],
    ['skipped_lines', String(summary.skipped_lines)],
    ['duration_sec', String(summary.duration_sec)],
  ];

  if (typeof summary.cost_usd === 'number') {
    rows.push(['cost_usd', formatUsd(summary.cost_usd)]);
  }

  const keyWidth = Math.max('Metric'.length, ...rows.map(([k]) => k.length));
  const valWidth = Math.max('Value'.length, ...rows.map(([, v]) => v.length));

  const header = `${'Metric'.padEnd(keyWidth)} | ${'Value'.padEnd(valWidth)}`;
  const divider = `${'-'.repeat(keyWidth)}-+-${'-'.repeat(valWidth)}`;
  const body = rows.map(([k, v]) => `${k.padEnd(keyWidth)} | ${v}`);

  const sections = [[header, divider, ...body].join('\n')];

  if (summary.by_model && typeof summary.by_model === 'object') {
    sections.push(formatByModelSection(summary.by_model));
  }

  return sections.join('\n\n');
}

/**
 * Format a multi-session directory report as a readable plain-text table.
 *
 * @param {{ sessions: Array<Record<string, any>>, totals: Record<string, any> }} report
 * @returns {string}
 */
export function formatDirectoryTable(report) {
  const { sessions, totals } = report;
  const hasCost = typeof totals.cost_usd === 'number';

  const headers = hasCost
    ? ['Session', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit', 'Cost (USD)', 'Skipped', 'Duration(s)']
    : ['Session', 'Turns', 'Input', 'Cache Read', 'Output', 'Total', 'Cache Hit', 'Skipped', 'Duration(s)'];

  const toRow = (label, item) => (hasCost
    ? [
        label,
        String(item.turns),
        String(item.input_tokens),
        String(item.cache_read_tokens),
        String(item.output_tokens),
        String(item.total_tokens),
        formatRatioPct(item.cache_hit_ratio),
        formatUsd(item.cost_usd ?? 0),
        String(item.skipped_lines),
        String(item.duration_sec),
      ]
    : [
        label,
        String(item.turns),
        String(item.input_tokens),
        String(item.cache_read_tokens),
        String(item.output_tokens),
        String(item.total_tokens),
        formatRatioPct(item.cache_hit_ratio),
        String(item.skipped_lines),
        String(item.duration_sec),
      ]);

  const sessionRows = sessions.map((s) => toRow(String(s.id), s));
  const totalRow = toRow(`TOTAL (${totals.sessions})`, totals);
  const allRows = [...sessionRows, totalRow];

  const rightAlign = hasCost
    ? new Set([1, 2, 3, 4, 5, 6, 7, 8, 9])
    : new Set([1, 2, 3, 4, 5, 6, 7, 8]);

  const lines = renderGrid(headers, allRows, rightAlign);
  const dividerLine = lines[1];
  const tableLines = [
    lines[0],
    dividerLine,
    ...lines.slice(2, lines.length - 1),
    dividerLine,
    lines[lines.length - 1],
  ];

  const sections = [tableLines.join('\n')];

  if (totals.by_model && typeof totals.by_model === 'object') {
    sections.push(formatByModelSection(totals.by_model));
  }

  return sections.join('\n\n');
}

/**
 * Format summary metrics or multi-session directory report according to the requested format.
 *
 * @param {Record<string, any>} data
 * @param {'json' | 'table'} format
 * @returns {string}
 */
export function formatOutput(data, format) {
  if (format === 'json') {
    return formatJson(data);
  }
  if (format === 'table') {
    if (Array.isArray(data.sessions) && data.totals) {
      return formatDirectoryTable(data);
    }
    return formatTable(data);
  }
  throw new Error(`Unsupported format: ${format}`);
}
