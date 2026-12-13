import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discoverTranscriptFiles, parseTranscriptFile } from '../src/parser.mjs';
import { estimateTokenCost, getModelPricing } from '../src/pricing.mjs';
import { computeAnalytics, filterSessions, formatSessionsCsv } from '../src/analytics.mjs';
import { renderDailyTokensSvg, renderModelUsageSvg, renderCacheBreakdownSvg } from '../public/js/charts.js';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

async function loadFixtureSessions() {
  const files = await discoverTranscriptFiles(FIXTURES_DIR);
  return Promise.all(files.map((f) => parseTranscriptFile(f)));
}

describe('Pricing & Analytics Engine', () => {
  it('estimates USD costs per model accurately with prefix and default fallbacks', () => {
    const costPro = estimateTokenCost({
      model: 'gemini-2.5-pro',
      input_tokens: 1_000_000,
      cache_read_tokens: 1_000_000,
      output_tokens: 1_000_000
    });
    assert.equal(costPro, 11.375);

    const prefixed = getModelPricing('gemini-2.5-flash-preview-09');
    assert.equal(prefixed.matchedModel, 'gemini-2.5-flash');

    const fallback = getModelPricing('unknown-custom-model');
    assert.equal(fallback.matchedModel, 'default');
  });

  it('computes totals, by_model, by_day, and cache_distribution rollups from fixtures', async () => {
    const sessions = await loadFixtureSessions();
    const analytics = computeAnalytics(sessions);

    assert.equal(analytics.totals.sessions, 8);
    assert.equal(analytics.totals.non_empty_sessions, 7);
    assert.equal(analytics.totals.corrupted_lines, 2);
    assert.ok(analytics.totals.total_tokens > 600_000);
    assert.ok(analytics.totals.estimated_cost_usd > 0);
    assert.ok(analytics.totals.cache_hit_rate > 0.5);

    // Sum of by_model tokens matches totals.total_tokens exactly (including multi-model conv-006)
    const modelTokenSum = analytics.by_model.reduce((acc, m) => acc + m.total_tokens, 0);
    assert.equal(modelTokenSum, analytics.totals.total_tokens);
    assert.equal(analytics.by_model.length, 3);

    // Days should include 2026-12-10 through 2026-12-13 plus unknown for empty conv-008
    const knownDays = analytics.by_day.filter((d) => d.day !== 'unknown').map((d) => d.day);
    assert.deepEqual(knownDays, ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);

    // Cache distribution buckets
    assert.equal(analytics.cache_distribution.buckets.length, 4);
    assert.equal(analytics.cache_distribution.cached_tokens, analytics.totals.cache_read_tokens);
  });

  it('filters and sorts sessions by model, minTokens, search, sort, and order', async () => {
    const sessions = await loadFixtureSessions();

    const flashOnly = filterSessions(sessions, { model: 'gemini-2.5-flash' });
    assert.deepEqual(flashOnly.map((s) => s.id).sort(), ['conv-005', 'conv-006']);

    const highToken = filterSessions(sessions, { minTokens: '100000', sort: 'total_tokens', order: 'desc' });
    assert.equal(highToken[0].id, 'conv-002');
    assert.ok(highToken.every((s) => s.total_tokens >= 100_000));

    const searched = filterSessions(sessions, { search: 'conv-004' });
    assert.equal(searched.length, 1);
    assert.equal(searched[0].id, 'conv-004');
  });

  it('formats CSV export with header row and renders pure SVG charts', async () => {
    const sessions = await loadFixtureSessions();
    const analytics = computeAnalytics(sessions);

    const csv = formatSessionsCsv(sessions);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 9); // header + 8 sessions
    assert.ok(lines[0].startsWith('id,model,models,started_at,'));

    assert.ok(renderDailyTokensSvg(analytics.by_day).startsWith('<svg'));
    assert.ok(renderModelUsageSvg(analytics.by_model).startsWith('<svg'));
    assert.ok(renderCacheBreakdownSvg(analytics.cache_distribution).startsWith('<svg'));
  });
});
