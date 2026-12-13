import { escapeHtml, formatPercent, formatTokens, formatUsd } from './formatters.mjs';

/**
 * Render stacked SVG bar chart for daily token usage.
 */
export function renderDailyTokenChart(container, byDay) {
  const rows = Array.isArray(byDay) ? byDay.filter((d) => d.day !== 'unknown') : [];
  if (rows.length === 0) {
    container.innerHTML = '<div class="empty-state">No dated sessions indexed.</div>';
    return;
  }

  const width = 420;
  const height = 210;
  const pad = { top: 18, right: 16, bottom: 34, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const maxTotal = Math.max(1, ...rows.map((r) => r.totalTokens || 0));
  const stepW = plotW / rows.length;
  const barW = Math.min(46, Math.max(16, stepW * 0.56));

  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const y = pad.top + plotH * (1 - f);
      const val = Math.round(maxTotal * f);
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#253451" stroke-dasharray="3 3" />
        <text x="${pad.left - 6}" y="${y + 4}" text-anchor="end" fill="#6f83a6" font-size="10" font-family="monospace">${escapeHtml(formatTokens(val))}</text>
      `;
    })
    .join('');

  const bars = rows
    .map((row, idx) => {
      const x = pad.left + idx * stepW + (stepW - barW) / 2;
      const inH = (row.inputTokens / maxTotal) * plotH;
      const cacheH = (row.cacheReadTokens / maxTotal) * plotH;
      const outH = (row.outputTokens / maxTotal) * plotH;

      const yIn = pad.top + plotH - inH;
      const yCache = yIn - cacheH;
      const yOut = yCache - outH;
      const shortDay = row.day.slice(5);

      return `
        <g>
          <title>${escapeHtml(row.day)}: ${formatTokens(row.totalTokens)} tokens (${formatUsd(row.totalCostUsd)})</title>
          <rect x="${x}" y="${yIn}" width="${barW}" height="${Math.max(0, inH)}" fill="#4ea1ff" rx="2" />
          <rect x="${x}" y="${yCache}" width="${barW}" height="${Math.max(0, cacheH)}" fill="#34d399" rx="2" />
          <rect x="${x}" y="${yOut}" width="${barW}" height="${Math.max(0, outH)}" fill="#a78bfa" rx="2" />
          <text x="${x + barW / 2}" y="${height - 12}" text-anchor="middle" fill="#9fb0cc" font-size="10" font-family="monospace">${escapeHtml(shortDay)}</text>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily token usage chart">
      ${gridLines}
      ${bars}
    </svg>
  `;
}

/**
 * Render horizontal SVG bar chart for token & cost breakdown by model.
 */
export function renderModelChart(container, byModel) {
  const rows = Array.isArray(byModel) ? byModel : [];
  if (rows.length === 0) {
    container.innerHTML = '<div class="empty-state">No model telemetry recorded.</div>';
    return;
  }

  const width = 420;
  const rowH = 54;
  const height = Math.max(180, rows.length * rowH + 18);
  const maxTokens = Math.max(1, ...rows.map((r) => r.totalTokens || 0));
  const barMaxW = 240;

  const items = rows
    .map((row, idx) => {
      const y = 14 + idx * rowH;
      const w = Math.max(4, (row.totalTokens / maxTokens) * barMaxW);
      const cacheW = row.totalTokens > 0 ? (row.cacheReadTokens / row.totalTokens) * w : 0;
      return `
        <g transform="translate(0, ${y})">
          <text x="4" y="13" fill="#eef4ff" font-size="11.5" font-family="monospace" font-weight="600">${escapeHtml(row.model)}</text>
          <text x="${width - 4}" y="13" text-anchor="end" fill="#9fb0cc" font-size="11" font-family="monospace">${escapeHtml(formatTokens(row.totalTokens))} · ${escapeHtml(formatUsd(row.totalCostUsd))}</text>
          <rect x="4" y="21" width="${barMaxW}" height="12" fill="#182338" rx="6" />
          <rect x="4" y="21" width="${w}" height="12" fill="#4ea1ff" rx="6" />
          <rect x="4" y="21" width="${cacheW}" height="12" fill="#34d399" rx="6" />
          <text x="${barMaxW + 14}" y="31" fill="#6f83a6" font-size="10.5" font-family="monospace">cache ${escapeHtml(formatPercent(row.cacheHitRate))}</text>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Token usage by model chart">
      ${items}
    </svg>
  `;
}

/**
 * Render SVG donut + bucket bar breakdown for cache hit rate distribution.
 */
export function renderCacheBreakdownChart(container, cacheDist) {
  if (!cacheDist) {
    container.innerHTML = '<div class="empty-state">No cache telemetry available.</div>';
    return;
  }

  const width = 420;
  const height = 210;
  const rate = Math.max(0, Math.min(1, Number(cacheDist.overallCacheHitRate) || 0));
  const r = 56;
  const cx = 82;
  const cy = 104;
  const circ = 2 * Math.PI * r;
  const dash = circ * rate;

  const buckets = Array.isArray(cacheDist.buckets) ? cacheDist.buckets : [];
  const maxCount = Math.max(1, ...buckets.map((b) => b.count || 0));
  const bucketRows = buckets
    .map((b, idx) => {
      const y = 28 + idx * 32;
      const barW = Math.round(((b.count || 0) / maxCount) * 145);
      return `
        <g transform="translate(174, ${y})">
          <text x="0" y="11" fill="#9fb0cc" font-size="10.5" font-family="monospace">${escapeHtml(b.label)}</text>
          <rect x="64" y="2" width="145" height="11" fill="#182338" rx="4" />
          <rect x="64" y="2" width="${barW}" height="11" fill="#22d3ee" rx="4" />
          <text x="218" y="11" fill="#eef4ff" font-size="10.5" font-family="monospace">${b.count}</text>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cache hit rate breakdown chart">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#182338" stroke-width="14" />
      <circle
        cx="${cx}"
        cy="${cy}"
        r="${r}"
        fill="none"
        stroke="#34d399"
        stroke-width="14"
        stroke-linecap="round"
        stroke-dasharray="${dash.toFixed(1)} ${(circ - dash).toFixed(1)}"
        transform="rotate(-90 ${cx} ${cy})"
      />
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#eef4ff" font-size="18" font-family="monospace" font-weight="700">${escapeHtml(formatPercent(rate))}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#6f83a6" font-size="10">overall cache</text>
      ${bucketRows}
    </svg>
  `;
}

/**
 * Render side-by-side SVG bar chart comparing token metrics between Group A and Group B.
 */
export function renderComparisonBarChart(container, comparison) {
  const groups = Array.isArray(comparison?.groups) ? comparison.groups : [];
  if (groups.length < 2) {
    container.innerHTML = '<div class="empty-state">Select sessions for Group A and Group B, then run comparison.</div>';
    return;
  }

  const groupA = groups[0];
  const groupB = groups[1];
  const categories = [
    { label: 'Input', a: Number(groupA.input_tokens) || 0, b: Number(groupB.input_tokens) || 0 },
    { label: 'Cache Read', a: Number(groupA.cache_read_tokens) || 0, b: Number(groupB.cache_read_tokens) || 0 },
    { label: 'Output', a: Number(groupA.output_tokens) || 0, b: Number(groupB.output_tokens) || 0 },
    { label: 'Total', a: Number(groupA.total_tokens) || 0, b: Number(groupB.total_tokens) || 0 },
  ];

  const width = 620;
  const height = 240;
  const pad = { top: 24, right: 20, bottom: 40, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const maxVal = Math.max(1, ...categories.flatMap((c) => [c.a, c.b]));
  const catStep = plotW / categories.length;
  const barW = Math.min(36, catStep * 0.28);
  const gap = 8;

  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const y = pad.top + plotH * (1 - f);
      const val = Math.round(maxVal * f);
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#253451" stroke-dasharray="3 3" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#6f83a6" font-size="10.5" font-family="monospace">${escapeHtml(formatTokens(val))}</text>
      `;
    })
    .join('');

  const barGroups = categories
    .map((cat, idx) => {
      const cx = pad.left + idx * catStep + catStep / 2;
      const hA = (cat.a / maxVal) * plotH;
      const hB = (cat.b / maxVal) * plotH;
      const xA = cx - barW - gap / 2;
      const xB = cx + gap / 2;
      const yA = pad.top + plotH - hA;
      const yB = pad.top + plotH - hB;

      return `
        <g>
          <rect x="${xA}" y="${yA}" width="${barW}" height="${Math.max(0, hA)}" fill="#4ea1ff" rx="4">
            <title>${escapeHtml(groupA.name)} ${cat.label}: ${formatTokens(cat.a)}</title>
          </rect>
          <text x="${xA + barW / 2}" y="${Math.max(pad.top + 10, yA - 5)}" text-anchor="middle" fill="#9fb0cc" font-size="9.5" font-family="monospace">${escapeHtml(formatTokens(cat.a))}</text>
          <rect x="${xB}" y="${yB}" width="${barW}" height="${Math.max(0, hB)}" fill="#22d3ee" rx="4">
            <title>${escapeHtml(groupB.name)} ${cat.label}: ${formatTokens(cat.b)}</title>
          </rect>
          <text x="${xB + barW / 2}" y="${Math.max(pad.top + 10, yB - 5)}" text-anchor="middle" fill="#9fb0cc" font-size="9.5" font-family="monospace">${escapeHtml(formatTokens(cat.b))}</text>
          <text x="${cx}" y="${height - 14}" text-anchor="middle" fill="#eef4ff" font-size="11" font-family="sans-serif">${escapeHtml(cat.label)}</text>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Side-by-side A/B group token comparison chart">
      ${gridLines}
      ${barGroups}
    </svg>
  `;
}
