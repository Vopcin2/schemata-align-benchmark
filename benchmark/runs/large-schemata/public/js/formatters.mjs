/**
 * Pure DOM-free formatting helpers shared by the Telemetry Studio UI and unit tests.
 */

export function formatTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

export function formatUsd(value) {
  const n = Number(value) || 0;
  if (n === 0) return '$0.0000';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(3)}`;
}

export function formatPercent(rate) {
  const n = Number(rate) || 0;
  return `${(n * 100).toFixed(1)}%`;
}

export function formatShortTimestamp(iso) {
  if (!iso || typeof iso !== 'string') return '--';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (match) return `${match[1]} ${match[2]}`;
  return iso;
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDeltaPct(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return 'N/A';
  const n = Number(pct);
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
}

export function formatSignedTokens(value) {
  const n = Number(value) || 0;
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}${formatTokens(Math.abs(n))}`;
}

export function formatSignedUsd(value) {
  const n = Number(value) || 0;
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}${formatUsd(Math.abs(n))}`;
}

export function formatSignedPctPoints(ratioDiff) {
  const pts = (Number(ratioDiff) || 0) * 100;
  return `${pts > 0 ? '+' : ''}${pts.toFixed(1)} pp`;
}

/**
 * Pure DOM-free Markdown builder for client-side A/B comparison downloads.
 */
export function buildComparisonMarkdown(comparison) {
  const groups = Array.isArray(comparison?.groups) ? comparison.groups : [];
  const deltas = comparison?.deltas || {};
  const base = groups[0];
  const target = groups[1];

  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines = [
    '# A/B Group Comparison Report',
    '',
    '## Group Summary',
    '',
    '| Group | Sessions | Turns | Input Tokens | Cache Read | Output Tokens | Total Tokens | Cache Hit % | Cost (USD) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const g of groups) {
    lines.push(
      `| ${esc(g.name)} | ${g.sessions_count} | ${g.turns} | ${Number(g.input_tokens || 0).toLocaleString('en-US')} | ${Number(g.cache_read_tokens || 0).toLocaleString('en-US')} | ${Number(g.output_tokens || 0).toLocaleString('en-US')} | ${Number(g.total_tokens || 0).toLocaleString('en-US')} | ${formatPercent(g.cache_hit_ratio)} | $${Number(g.cost_usd || 0).toFixed(4)} |`
    );
  }

  if (base && target) {
    lines.push(
      '',
      `## Deltas (${esc(target.name)} vs ${esc(base.name)})`,
      '',
      `| Metric | ${esc(base.name)} | ${esc(target.name)} | Diff | % Change |`,
      '| --- | ---: | ---: | ---: | ---: |',
      `| turns | ${base.turns} | ${target.turns} | ${deltas.turns?.diff ?? 0} | ${formatDeltaPct(deltas.turns?.pct_change)} |`,
      `| input_tokens | ${base.input_tokens} | ${target.input_tokens} | ${deltas.input_tokens?.diff ?? 0} | ${formatDeltaPct(deltas.input_tokens?.pct_change)} |`,
      `| cache_read_tokens | ${base.cache_read_tokens} | ${target.cache_read_tokens} | ${deltas.cache_read_tokens?.diff ?? 0} | ${formatDeltaPct(deltas.cache_read_tokens?.pct_change)} |`,
      `| output_tokens | ${base.output_tokens} | ${target.output_tokens} | ${deltas.output_tokens?.diff ?? 0} | ${formatDeltaPct(deltas.output_tokens?.pct_change)} |`,
      `| total_tokens | ${base.total_tokens} | ${target.total_tokens} | ${deltas.total_tokens?.diff ?? 0} | ${formatDeltaPct(deltas.total_tokens?.pct_change)} |`,
      `| cost_usd | $${Number(base.cost_usd || 0).toFixed(4)} | $${Number(target.cost_usd || 0).toFixed(4)} | ${formatSignedUsd(deltas.cost_usd?.diff)} | ${formatDeltaPct(deltas.cost_usd?.pct_change)} |`,
      `| cache_hit_ratio | ${formatPercent(base.cache_hit_ratio)} | ${formatPercent(target.cache_hit_ratio)} | ${formatSignedPctPoints(deltas.cache_hit_ratio?.diff)} | ${formatDeltaPct(deltas.cache_hit_ratio?.pct_change)} |`
    );
  }

  return `${lines.join('\n')}\n`;
}
