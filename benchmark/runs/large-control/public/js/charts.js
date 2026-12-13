import { escapeHtml, formatPercent, formatTokens, formatUsd } from './formatters.js';

export function renderDailyTokensSvg(byDay) {
  if (!Array.isArray(byDay) || byDay.length === 0) {
    return '<p class="muted">No daily token data yet.</p>';
  }

  const width = 460;
  const height = 220;
  const pad = { top: 18, right: 14, bottom: 34, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxTokens = Math.max(1, ...byDay.map((d) => d.totalTokens || 0));
  const slotW = plotW / byDay.length;
  const barW = Math.min(46, Math.max(14, slotW * 0.62));

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = pad.top + plotH * (1 - ratio);
      const label = formatTokens(maxTokens * ratio);
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="#24324c" stroke-dasharray="3 3" />
        <text x="${pad.left - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHtml(label)}</text>
      `;
    })
    .join('');

  const bars = byDay
    .map((row, idx) => {
      const cx = pad.left + idx * slotW + slotW / 2;
      const x = cx - barW / 2;
      const hInput = ((row.inputTokens || 0) / maxTokens) * plotH;
      const hCache = ((row.cacheReadTokens || 0) / maxTokens) * plotH;
      const hOutput = ((row.outputTokens || 0) / maxTokens) * plotH;

      const yInput = pad.top + plotH - hInput;
      const yCache = yInput - hCache;
      const yOutput = yCache - hOutput;
      const dayLabel = row.day.slice(5);
      const tip = `${row.day}: ${formatTokens(row.totalTokens)} tokens (${formatUsd(row.costUsd)})`;

      return `
        <g>
          <title>${escapeHtml(tip)}</title>
          <rect x="${x.toFixed(1)}" y="${yInput.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hInput).toFixed(1)}" fill="#818cf8" rx="1" />
          <rect x="${x.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hCache).toFixed(1)}" fill="#38bdf8" rx="1" />
          <rect x="${x.toFixed(1)}" y="${yOutput.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hOutput).toFixed(1)}" fill="#34d399" rx="1" />
          <text x="${cx.toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="#cbd5e1" font-size="10">${escapeHtml(dayLabel)}</text>
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily token usage stacked bar chart">${gridLines}${bars}</svg>`;
}

export function renderModelBreakdownSvg(byModel) {
  if (!Array.isArray(byModel) || byModel.length === 0) {
    return '<p class="muted">No model telemetry recorded yet.</p>';
  }

  const rowH = 44;
  const width = 460;
  const height = Math.max(180, byModel.length * rowH + 20);
  const maxTokens = Math.max(1, ...byModel.map((m) => m.totalTokens || 0));
  const barX = 10;
  const barMaxW = width - 20;

  const rows = byModel
    .map((m, idx) => {
      const y = 12 + idx * rowH;
      const totalW = Math.max(4, (m.totalTokens / maxTokens) * barMaxW);
      const inputW = m.totalTokens > 0 ? (m.inputTokens / m.totalTokens) * totalW : 0;
      const cacheW = m.totalTokens > 0 ? (m.cacheReadTokens / m.totalTokens) * totalW : 0;
      const outputW = Math.max(0, totalW - inputW - cacheW);

      return `
        <g>
          <text x="${barX}" y="${y + 11}" fill="#f1f5f9" font-size="11" font-weight="600">${escapeHtml(m.model)}</text>
          <text x="${width - 10}" y="${y + 11}" text-anchor="end" fill="#94a3b8" font-size="11">${escapeHtml(formatTokens(m.totalTokens))} · ${escapeHtml(formatUsd(m.costUsd))}</text>
          <rect x="${barX}" y="${y + 18}" width="${barMaxW}" height="12" rx="6" fill="#1c283e" />
          <rect x="${barX}" y="${y + 18}" width="${inputW.toFixed(1)}" height="12" rx="4" fill="#818cf8" />
          <rect x="${(barX + inputW).toFixed(1)}" y="${y + 18}" width="${cacheW.toFixed(1)}" height="12" fill="#38bdf8" />
          <rect x="${(barX + inputW + cacheW).toFixed(1)}" y="${y + 18}" width="${outputW.toFixed(1)}" height="12" rx="4" fill="#34d399" />
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Model token breakdown chart">${rows}</svg>`;
}

export function renderCacheBreakdownSvg(cacheDist) {
  if (!cacheDist) {
    return '<p class="muted">No cache metrics available.</p>';
  }

  const width = 460;
  const height = 220;
  const cx = 92;
  const cy = 108;
  const r = 64;
  const circumference = 2 * Math.PI * r;
  const hitRate = Math.min(1, Math.max(0, Number(cacheDist.cacheHitRate) || 0));
  const hitDash = hitRate * circumference;

  const buckets = Array.isArray(cacheDist.buckets) ? cacheDist.buckets : [];
  const maxCount = Math.max(1, ...buckets.map((b) => b.count || 0));

  const bucketBars = buckets
    .map((bucket, idx) => {
      const y = 32 + idx * 32;
      const barW = ((bucket.count || 0) / maxCount) * 160;
      return `
        <g>
          <text x="195" y="${y + 12}" fill="#cbd5e1" font-size="11">${escapeHtml(bucket.label)}</text>
          <rect x="255" y="${y + 2}" width="160" height="12" rx="6" fill="#1c283e" />
          <rect x="255" y="${y + 2}" width="${barW.toFixed(1)}" height="12" rx="6" fill="#38bdf8" />
          <text x="424" y="${y + 12}" fill="#94a3b8" font-size="11">${bucket.count}</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cache hit rate gauge and distribution">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#1c283e" stroke-width="16" />
      <circle
        cx="${cx}"
        cy="${cy}"
        r="${r}"
        fill="none"
        stroke="#38bdf8"
        stroke-width="16"
        stroke-linecap="round"
        stroke-dasharray="${hitDash.toFixed(1)} ${circumference.toFixed(1)}"
        transform="rotate(-90 ${cx} ${cy})"
      />
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#f1f5f9" font-size="20" font-weight="700">${escapeHtml(formatPercent(hitRate))}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#94a3b8" font-size="10">Prompt Cache Hit</text>
      <text x="${cx}" y="${height - 10}" text-anchor="middle" fill="#34d399" font-size="11">Saved ${escapeHtml(formatUsd(cacheDist.cacheSavingsUsd))}</text>
      <text x="195" y="18" fill="#94a3b8" font-size="11" font-weight="600">Sessions by Cache Rate</text>
      ${bucketBars}
    </svg>
  `;
}

export function renderGroupComparisonSvg(groups) {
  if (!Array.isArray(groups) || groups.length === 0) {
    return '<p class="muted">Select sessions and run comparison to visualize token bars.</p>';
  }

  const width = 560;
  const height = 240;
  const pad = { top: 26, right: 20, bottom: 48, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxTokens = Math.max(1, ...groups.map((g) => Number(g.total_tokens) || 0));
  const slotW = plotW / groups.length;
  const barW = Math.min(86, Math.max(28, slotW * 0.45));

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = pad.top + plotH * (1 - ratio);
      const label = formatTokens(maxTokens * ratio);
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="#24324c" stroke-dasharray="3 3" />
        <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHtml(label)}</text>
      `;
    })
    .join('');

  const bars = groups
    .map((g, idx) => {
      const cx = pad.left + idx * slotW + slotW / 2;
      const x = cx - barW / 2;
      const inputTok = Number(g.input_tokens) || 0;
      const cacheTok = Number(g.cache_read_tokens) || 0;
      const outputTok = Number(g.output_tokens) || 0;
      const totalTok = Number(g.total_tokens) || 0;

      const hInput = (inputTok / maxTokens) * plotH;
      const hCache = (cacheTok / maxTokens) * plotH;
      const hOutput = (outputTok / maxTokens) * plotH;

      const yInput = pad.top + plotH - hInput;
      const yCache = yInput - hCache;
      const yOutput = yCache - hOutput;
      const topLabelY = Math.max(14, yOutput - 6);
      const tip = `${g.name}: ${formatTokens(totalTok)} tokens | ${formatUsd(g.cost_usd)} | cache ${formatPercent(g.cache_hit_ratio)}`;

      return `
        <g>
          <title>${escapeHtml(tip)}</title>
          <rect x="${x.toFixed(1)}" y="${yInput.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hInput).toFixed(1)}" fill="#818cf8" rx="2" />
          <rect x="${x.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hCache).toFixed(1)}" fill="#38bdf8" rx="2" />
          <rect x="${x.toFixed(1)}" y="${yOutput.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hOutput).toFixed(1)}" fill="#34d399" rx="2" />
          <text x="${cx.toFixed(1)}" y="${topLabelY.toFixed(1)}" text-anchor="middle" fill="#f1f5f9" font-size="11" font-weight="600">${escapeHtml(formatTokens(totalTok))}</text>
          <text x="${cx.toFixed(1)}" y="${height - 24}" text-anchor="middle" fill="#e2e8f0" font-size="11" font-weight="600">${escapeHtml(g.name)}</text>
          <text x="${cx.toFixed(1)}" y="${height - 9}" text-anchor="middle" fill="#94a3b8" font-size="10">${escapeHtml(`${g.sessions_count} sess · ${formatUsd(g.cost_usd)}`)}</text>
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Side-by-side group token comparison chart">${gridLines}${bars}</svg>`;
}
