/**
 * Formats a transcript metrics summary as pretty-printed JSON.
 *
 * @param {Record<string, unknown>} summary
 * @returns {string}
 */
export function formatJson(summary) {
  return JSON.stringify(summary, null, 2);
}

/**
 * Formats a transcript metrics summary as a readable ASCII table.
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
 *   duration_sec: number
 * }} summary
 * @returns {string}
 */
export function formatTable(summary) {
  const ratioPct = `${(summary.cache_hit_ratio * 100).toFixed(1)}%`;
  const ratioStr = `${summary.cache_hit_ratio.toFixed(4)} (${ratioPct})`;

  const rows = [
    ['id', String(summary.id)],
    ['turns', String(summary.turns)],
    ['input_tokens', String(summary.input_tokens)],
    ['cache_read_tokens', String(summary.cache_read_tokens)],
    ['output_tokens', String(summary.output_tokens)],
    ['total_tokens', String(summary.total_tokens)],
    ['cache_hit_ratio', ratioStr],
    ['models', summary.models.length > 0 ? summary.models.join(', ') : '-'],
    ['skipped_lines', String(summary.skipped_lines)],
    ['duration_sec', `${summary.duration_sec}s`],
  ];

  const keyHeader = 'Metric';
  const valHeader = 'Value';
  const keyWidth = Math.max(keyHeader.length, ...rows.map(([k]) => k.length));
  const valWidth = Math.max(valHeader.length, ...rows.map(([, v]) => v.length));

  const border = `+-${'-'.repeat(keyWidth)}-+-${'-'.repeat(valWidth)}-+`;
  const header = `| ${keyHeader.padEnd(keyWidth)} | ${valHeader.padEnd(valWidth)} |`;
  const body = rows.map(
    ([k, v]) => `| ${k.padEnd(keyWidth)} | ${v.padEnd(valWidth)} |`
  );

  return [border, header, border, ...body, border].join('\n');
}

/**
 * Formats a summary using the requested output format ('json' or 'table').
 *
 * @param {any} summary
 * @param {'json' | 'table'} format
 * @returns {string}
 */
export function formatSummary(summary, format) {
  if (format === 'json') {
    return formatJson(summary);
  }
  if (format === 'table') {
    return formatTable(summary);
  }
  throw new Error(`Unsupported format: ${format}. Expected "json" or "table".`);
}
