/**
 * Pure DOM-free SVG chart renderers for Telemetry Studio.
 */

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatCompactTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function renderDailyTokensSvg(byDay = []) {
  const rows = (Array.isArray(byDay) ? byDay : []).filter((d) => d && d.day !== 'unknown');
  if (rows.length === 0) {
    return `<svg viewBox="0 0 420 200" role="img" aria-label="Daily tokens empty"><text x="210" y="104" text-anchor="middle" fill="#8fa3c7" font-size="13">No daily token data</text></svg>`;
  }

  const W = 440;
  const H = 220;
  const padL = 46;
  const padR = 14;
  const padT = 16;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxTotal = Math.max(1, ...rows.map((r) => Number(r.total_tokens) || 0));
  const slotW = plotW / rows.length;
  const barW = Math.min(48, Math.max(12, slotW * 0.62));

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const y = padT + plotH * (1 - frac);
    const val = formatCompactTokens(maxTotal * frac);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#243252" stroke-dasharray="3 3" />
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#8fa3c7" font-size="10">${val}</text>
    `;
  });

  const bars = rows.map((row, idx) => {
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const cacheH = ((Number(row.cache_read_tokens) || 0) / maxTotal) * plotH;
    const inputH = ((Number(row.input_tokens) || 0) / maxTotal) * plotH;
    const outH = ((Number(row.output_tokens) || 0) / maxTotal) * plotH;

    const yCache = padT + plotH - cacheH;
    const yInput = yCache - inputH;
    const yOut = yInput - outH;
    const label = escapeXml(String(row.day).slice(5));

    return `
      <g>
        <title>${escapeXml(row.day)}: ${formatCompactTokens(row.total_tokens)} tokens ($${(row.estimated_cost_usd || 0).toFixed(4)})</title>
        <rect x="${x.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${cacheH.toFixed(1)}" fill="#34d399" rx="2" />
        <rect x="${x.toFixed(1)}" y="${yInput.toFixed(1)}" width="${barW.toFixed(1)}" height="${inputH.toFixed(1)}" fill="#38bdf8" />
        <rect x="${x.toFixed(1)}" y="${yOut.toFixed(1)}" width="${barW.toFixed(1)}" height="${outH.toFixed(1)}" fill="#a78bfa" rx="2" />
        <text x="${(x + barW / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" fill="#8fa3c7" font-size="10">${label}</text>
      </g>
    `;
  });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily token usage chart">${gridLines.join('')}${bars.join('')}</svg>`;
}

export function renderModelUsageSvg(byModel = []) {
  const rows = Array.isArray(byModel) ? byModel : [];
  if (rows.length === 0) {
    return `<svg viewBox="0 0 420 200" role="img" aria-label="Model usage empty"><text x="210" y="104" text-anchor="middle" fill="#8fa3c7" font-size="13">No model usage data</text></svg>`;
  }

  const W = 440;
  const rowH = 44;
  const H = Math.max(180, rows.length * rowH + 24);
  const maxTokens = Math.max(1, ...rows.map((r) => Number(r.total_tokens) || 0));
  const palette = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb7185'];

  const items = rows.map((row, idx) => {
    const y = 16 + idx * rowH;
    const barMaxW = W - 28;
    const barW = Math.max(6, ((Number(row.total_tokens) || 0) / maxTokens) * barMaxW);
    const color = palette[idx % palette.length];
    const costText = `$${(Number(row.estimated_cost_usd) || 0).toFixed(4)}`;
    const tokText = `${formatCompactTokens(row.total_tokens)} tok`;

    return `
      <g>
        <text x="14" y="${y + 12}" fill="#e6edf8" font-size="12" font-weight="600">${escapeXml(row.model)}</text>
        <text x="${W - 14}" y="${y + 12}" text-anchor="end" fill="#8fa3c7" font-size="11">${tokText} · ${costText}</text>
        <rect x="14" y="${y + 19}" width="${barMaxW}" height="10" fill="#17213a" rx="5" />
        <rect x="14" y="${y + 19}" width="${barW.toFixed(1)}" height="10" fill="${color}" rx="5" />
      </g>
    `;
  });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Usage by model chart">${items.join('')}</svg>`;
}

export function renderCacheBreakdownSvg(cacheDist = {}) {
  const cached = Number(cacheDist.cached_tokens) || 0;
  const uncached = Number(cacheDist.uncached_input_tokens) || 0;
  const output = Number(cacheDist.output_tokens) || 0;
  const total = cached + uncached + output;
  const hitRatePct = ((Number(cacheDist.overall_cache_hit_rate) || 0) * 100).toFixed(1);
  const buckets = Array.isArray(cacheDist.buckets) ? cacheDist.buckets : [];

  const W = 440;
  const H = 220;
  const cx = 94;
  const cy = 110;
  const r = 64;
  const circumference = 2 * Math.PI * r;

  const cachedLen = total > 0 ? (cached / total) * circumference : 0;
  const uncachedLen = total > 0 ? (uncached / total) * circumference : 0;
  const outputLen = total > 0 ? (output / total) * circumference : 0;

  const maxBucket = Math.max(1, ...buckets.map((b) => Number(b.count) || 0));
  const bucketSvg = buckets.map((b, i) => {
    const y = 36 + i * 40;
    const barW = ((Number(b.count) || 0) / maxBucket) * 180;
    return `
      <g>
        <text x="206" y="${y}" fill="#8fa3c7" font-size="11">${escapeXml(b.range)} cache rate</text>
        <text x="424" y="${y}" text-anchor="end" fill="#e6edf8" font-size="11" font-weight="600">${b.count} sess</text>
        <rect x="206" y="${y + 7}" width="218" height="9" fill="#17213a" rx="4" />
        <rect x="206" y="${y + 7}" width="${barW.toFixed(1)}" height="9" fill="#34d399" rx="4" />
      </g>
    `;
  });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cache rate breakdown chart">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#17213a" stroke-width="18" />
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#34d399" stroke-width="18"
      stroke-dasharray="${cachedLen.toFixed(2)} ${circumference.toFixed(2)}"
      transform="rotate(-90 ${cx} ${cy})" />
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#38bdf8" stroke-width="18"
      stroke-dasharray="${uncachedLen.toFixed(2)} ${circumference.toFixed(2)}"
      stroke-dashoffset="${(-cachedLen).toFixed(2)}"
      transform="rotate(-90 ${cx} ${cy})" />
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#a78bfa" stroke-width="18"
      stroke-dasharray="${outputLen.toFixed(2)} ${circumference.toFixed(2)}"
      stroke-dashoffset="${(-(cachedLen + uncachedLen)).toFixed(2)}"
      transform="rotate(-90 ${cx} ${cy})" />
    <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#e6edf8" font-size="20" font-weight="700">${hitRatePct}%</text>
    <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="#8fa3c7" font-size="11">Cache Hit</text>
    ${bucketSvg.join('')}
  </svg>`;
}
