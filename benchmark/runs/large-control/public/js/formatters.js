export function formatTokens(value) {
  const num = Number(value) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return Math.round(num).toLocaleString('en-US');
}

export function formatExactTokens(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

export function formatUsd(value) {
  const num = Number(value) || 0;
  if (num === 0) return '$0.00';
  if (num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(3)}`;
}

export function formatPercent(rate) {
  return `${((Number(rate) || 0) * 100).toFixed(1)}%`;
}

export function formatDuration(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  if (safe < 1000) return `${Math.round(safe)}ms`;
  const secs = Math.round(safe / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

export function formatTimestamp(iso) {
  if (!iso) return '—';
  return String(iso).replace('T', ' ').replace(/\.\d+Z$/, 'Z').slice(0, 19);
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatPctChange(pct) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) {
    return 'N/A';
  }
  const num = Number(pct);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(1)}%`;
}

export function formatSignedDelta(diff, kind = 'int') {
  const num = Number(diff) || 0;
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  const abs = Math.abs(num);
  if (kind === 'usd') {
    if (abs === 0) return '$0.00';
    return `${sign}${abs < 0.01 ? `$${abs.toFixed(4)}` : `$${abs.toFixed(3)}`}`;
  }
  if (kind === 'rate') {
    return `${num > 0 ? '+' : ''}${(num * 100).toFixed(1)} pp`;
  }
  if (kind === 'tokens') {
    return `${sign}${formatTokens(abs)}`;
  }
  return `${sign}${Math.round(abs).toLocaleString('en-US')}`;
}

export function formatGroupComparisonMarkdown({ groups, deltas }) {
  if (!Array.isArray(groups) || groups.length < 2 || !deltas) {
    return '# A/B Group Telemetry Comparison\n\nNo comparison data.\n';
  }
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const [groupA, groupB] = groups;
  const lines = [
    '# A/B Group Telemetry Comparison',
    '',
    '## Group Summary',
    '',
    '| Group | Sessions | Turns | Input Tokens | Cache Read Tokens | Output Tokens | Total Tokens | Cache Hit Ratio | Cost (USD) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const g of groups) {
    lines.push(
      `| ${esc(g.name)} | ${g.sessions_count} | ${g.turns} | ${formatExactTokens(g.input_tokens)} | ${formatExactTokens(g.cache_read_tokens)} | ${formatExactTokens(g.output_tokens)} | ${formatExactTokens(g.total_tokens)} | ${formatPercent(g.cache_hit_ratio)} | $${(Number(g.cost_usd) || 0).toFixed(4)} |`,
    );
  }

  lines.push(
    '',
    `## Deltas (${esc(groupB.name)} vs ${esc(groupA.name)})`,
    '',
    `| Metric | ${esc(groupA.name)} | ${esc(groupB.name)} | Diff | % Change |`,
    '| :--- | ---: | ---: | ---: | ---: |',
    `| Sessions | ${groupA.sessions_count} | ${groupB.sessions_count} | ${formatSignedDelta(deltas.sessions_count?.diff, 'int')} | ${formatPctChange(deltas.sessions_count?.pct_change)} |`,
    `| Turns | ${groupA.turns} | ${groupB.turns} | ${formatSignedDelta(deltas.turns?.diff, 'int')} | ${formatPctChange(deltas.turns?.pct_change)} |`,
    `| Input Tokens | ${formatExactTokens(groupA.input_tokens)} | ${formatExactTokens(groupB.input_tokens)} | ${formatSignedDelta(deltas.input_tokens?.diff, 'int')} | ${formatPctChange(deltas.input_tokens?.pct_change)} |`,
    `| Cache Read Tokens | ${formatExactTokens(groupA.cache_read_tokens)} | ${formatExactTokens(groupB.cache_read_tokens)} | ${formatSignedDelta(deltas.cache_read_tokens?.diff, 'int')} | ${formatPctChange(deltas.cache_read_tokens?.pct_change)} |`,
    `| Output Tokens | ${formatExactTokens(groupA.output_tokens)} | ${formatExactTokens(groupB.output_tokens)} | ${formatSignedDelta(deltas.output_tokens?.diff, 'int')} | ${formatPctChange(deltas.output_tokens?.pct_change)} |`,
    `| Total Tokens | ${formatExactTokens(groupA.total_tokens)} | ${formatExactTokens(groupB.total_tokens)} | ${formatSignedDelta(deltas.total_tokens?.diff, 'int')} | ${formatPctChange(deltas.total_tokens?.pct_change)} |`,
    `| Cost (USD) | $${(Number(groupA.cost_usd) || 0).toFixed(4)} | $${(Number(groupB.cost_usd) || 0).toFixed(4)} | ${formatSignedDelta(deltas.cost_usd?.diff, 'usd')} | ${formatPctChange(deltas.cost_usd?.pct_change)} |`,
    `| Cache Hit Ratio | ${formatPercent(groupA.cache_hit_ratio)} | ${formatPercent(groupB.cache_hit_ratio)} | ${formatSignedDelta(deltas.cache_hit_ratio?.diff, 'rate')} | ${formatPctChange(deltas.cache_hit_ratio?.pct_change)} |`,
    '',
    '## Group Sessions',
    '',
  );

  for (const g of groups) {
    lines.push(`- **${esc(g.name)}**: ${esc((g.sessionIds || []).join(', ') || '(none)')}`);
  }

  lines.push('');
  return lines.join('\n');
}
