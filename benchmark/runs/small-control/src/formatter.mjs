/**
 * Format summary object as pretty-printed JSON.
 *
 * @param {Record<string, unknown>} summary
 * @returns {string}
 */
export function formatJson(summary) {
  return JSON.stringify(summary, null, 2);
}

/**
 * Format a cache hit ratio for human-readable table display.
 *
 * @param {number} ratio
 * @returns {string}
 */
function formatRatio(ratio) {
  const pct = (ratio * 100).toFixed(1);
  const decimal = ratio === 0 ? '0' : ratio.toFixed(4);
  return `${decimal} (${pct}%)`;
}

/**
 * Format a cache hit ratio compactly as a percentage for multi-column tables.
 *
 * @param {number} ratio
 * @returns {string}
 */
function formatPercent(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * Format USD cost with 6 decimal places for sub-cent precision.
 *
 * @param {number} costUsd
 * @returns {string}
 */
function formatCostUsd(costUsd) {
  return `$${costUsd.toFixed(6)}`;
}

/**
 * Render an ASCII bordered table with optional footer row separated by a divider.
 *
 * @param {string[]} headers
 * @param {string[][]} rows
 * @param {{ rightAlignCols?: Set<number>, footerRow?: string[] }} [options]
 * @returns {string}
 */
function renderGridTable(headers, rows, options = {}) {
  const rightAlignCols = options.rightAlignCols ?? new Set();
  const footerRow = options.footerRow ?? null;

  const allRows = footerRow ? [headers, ...rows, footerRow] : [headers, ...rows];
  const widths = headers.map((_, colIdx) =>
    Math.max(...allRows.map((row) => row[colIdx].length)),
  );

  const border = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;

  const formatRow = (row, isHeader = false) => {
    const cells = row.map((cell, idx) => {
      if (!isHeader && rightAlignCols.has(idx)) {
        return cell.padStart(widths[idx]);
      }
      return cell.padEnd(widths[idx]);
    });
    return `| ${cells.join(' | ')} |`;
  };

  const lines = [border, formatRow(headers, true), border];
  for (const row of rows) {
    lines.push(formatRow(row, false));
  }
  if (footerRow) {
    lines.push(border);
    lines.push(formatRow(footerRow, false));
  }
  lines.push(border);

  return lines.join('\n');
}

/**
 * Format a per-model breakdown section as a readable ASCII table.
 *
 * @param {Record<string, {
 *   turns: number,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number,
 *   total_tokens: number
 * }>} byModel
 * @returns {string}
 */
export function formatByModelTable(byModel) {
  const entries = Object.entries(byModel);
  if (entries.length === 0) {
    return 'By Model:\n(none)';
  }

  const headers = ['Model', 'Turns', 'Input', 'Cache Read', 'Output', 'Total'];
  const rows = entries.map(([modelName, stats]) => [
    modelName,
    String(stats.turns),
    String(stats.input_tokens),
    String(stats.cache_read_tokens),
    String(stats.output_tokens),
    String(stats.total_tokens),
  ]);

  const table = renderGridTable(headers, rows, {
    rightAlignCols: new Set([1, 2, 3, 4, 5]),
  });

  return `By Model:\n${table}`;
}

/**
 * Format summary object as a readable key-value table, with optional cost row
 * and per-model breakdown section.
 *
 * @param {{
 *   id: string,
 *   turns: number,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number,
 *   total_tokens: number,
 *   cache_hit_ratio: number,
 *   models: string[],
 *   skipped_lines: number,
 *   duration_sec: number,
 *   by_model?: Record<string, {
 *     turns: number,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     total_tokens: number
 *   }>,
 *   cost_usd?: number
 * }} summary
 * @returns {string}
 */
export function formatTable(summary) {
  const rows = [
    ['id', summary.id],
    ['turns', String(summary.turns)],
    ['input_tokens', String(summary.input_tokens)],
    ['cache_read_tokens', String(summary.cache_read_tokens)],
    ['output_tokens', String(summary.output_tokens)],
    ['total_tokens', String(summary.total_tokens)],
    ['cache_hit_ratio', formatRatio(summary.cache_hit_ratio)],
    ['models', summary.models.length > 0 ? summary.models.join(', ') : '(none)'],
    ['skipped_lines', String(summary.skipped_lines)],
    ['duration_sec', String(summary.duration_sec)],
  ];

  if (typeof summary.cost_usd === 'number') {
    rows.push(['cost_usd', formatCostUsd(summary.cost_usd)]);
  }

  const keyWidth = Math.max(...rows.map(([key]) => key.length), 'Metric'.length);
  const valWidth = Math.max(...rows.map(([, val]) => val.length), 'Value'.length);

  const border = `+${'-'.repeat(keyWidth + 2)}+${'-'.repeat(valWidth + 2)}+`;
  const header = `| ${'Metric'.padEnd(keyWidth)} | ${'Value'.padEnd(valWidth)} |`;
  const body = rows.map(
    ([key, val]) => `| ${key.padEnd(keyWidth)} | ${val.padEnd(valWidth)} |`,
  );

  const mainTable = [border, header, border, ...body, border].join('\n');

  if (summary.by_model && typeof summary.by_model === 'object') {
    return `${mainTable}\n\n${formatByModelTable(summary.by_model)}`;
  }

  return mainTable;
}

/**
 * Format multi-session directory summary as a readable summary table.
 *
 * @param {{
 *   sessions: Array<{
 *     id: string,
 *     turns: number,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     total_tokens: number,
 *     cache_hit_ratio: number,
 *     duration_sec: number,
 *     cost_usd?: number
 *   }>,
 *   totals: {
 *     sessions: number,
 *     turns: number,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     total_tokens: number,
 *     cache_hit_ratio: number,
 *     duration_sec: number,
 *     by_model?: Record<string, {
 *       turns: number,
 *       input_tokens: number,
 *       cache_read_tokens: number,
 *       output_tokens: number,
 *       total_tokens: number
 *     }>,
 *     cost_usd?: number
 *   }
 * }} report
 * @returns {string}
 */
export function formatDirectoryTable(report) {
  const includeCost = typeof report.totals.cost_usd === 'number';

  const headers = [
    'Session',
    'Turns',
    'Input',
    'Cache Read',
    'Output',
    'Total',
    'Cache Hit',
    'Duration (s)',
  ];
  const rightAlignCols = new Set([1, 2, 3, 4, 5, 6, 7]);

  if (includeCost) {
    headers.push('Cost (USD)');
    rightAlignCols.add(8);
  }

  const rows = report.sessions.map((session) => {
    const row = [
      session.id,
      String(session.turns),
      String(session.input_tokens),
      String(session.cache_read_tokens),
      String(session.output_tokens),
      String(session.total_tokens),
      formatPercent(session.cache_hit_ratio),
      String(session.duration_sec),
    ];
    if (includeCost) {
      row.push(formatCostUsd(session.cost_usd ?? 0));
    }
    return row;
  });

  const footerRow = [
    `TOTAL (${report.totals.sessions})`,
    String(report.totals.turns),
    String(report.totals.input_tokens),
    String(report.totals.cache_read_tokens),
    String(report.totals.output_tokens),
    String(report.totals.total_tokens),
    formatPercent(report.totals.cache_hit_ratio),
    String(report.totals.duration_sec),
  ];

  if (includeCost) {
    footerRow.push(formatCostUsd(report.totals.cost_usd));
  }

  const mainTable = renderGridTable(headers, rows, {
    rightAlignCols,
    footerRow,
  });

  if (report.totals.by_model && typeof report.totals.by_model === 'object') {
    return `${mainTable}\n\n${formatByModelTable(report.totals.by_model)}`;
  }

  return mainTable;
}

/**
 * Dispatch formatting based on requested format ('json' or 'table').
 * Supports both single-session summaries and directory reports.
 *
 * @param {object} summary
 * @param {'json' | 'table'} format
 * @returns {string}
 */
export function formatSummary(summary, format) {
  if (format === 'json') {
    return formatJson(summary);
  }
  if (format === 'table') {
    if (summary && Array.isArray(summary.sessions) && summary.totals) {
      return formatDirectoryTable(summary);
    }
    return formatTable(summary);
  }
  throw new Error(`Unsupported format: ${format}. Expected "json" or "table".`);
}
