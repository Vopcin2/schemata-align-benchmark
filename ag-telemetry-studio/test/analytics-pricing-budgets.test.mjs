import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { formatPercent, formatTokens, formatUsd } from '../public/js/formatters.mjs';
import { computeAnalytics, querySessions } from '../src/core/analytics.mjs';
import { evaluateAlerts, loadBudgets, saveBudgets } from '../src/core/budgets.mjs';
import { exportSessionsCsv, exportTelemetryJson } from '../src/core/exporter.mjs';
import { estimateStepCost, getModelPricing } from '../src/core/pricing.mjs';
import { TelemetryStore } from '../src/core/store.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('Pricing, analytics rollups, budgets/alerts, and export', () => {
  let tmpDir;
  let store;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-analytics-test-'));
    store = new TelemetryStore({
      rootDir: FIXTURES_DIR,
      storePath: path.join(tmpDir, 'index.json'),
    });
    await store.sync();
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('calculates per-model USD pricing and cache savings accurately', () => {
    const neonRates = getModelPricing('gemini-4-neon-high');
    assert.equal(neonRates.inputPer1M, 2.5);

    const stepCost = estimateStepCost({
      model: 'gemini-2.5-flash',
      inputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    assert.equal(stepCost.inputCostUsd, 0.15);
    assert.equal(stepCost.cacheReadCostUsd, 0.0375);
    assert.equal(stepCost.outputCostUsd, 0.6);
    assert.equal(stepCost.totalCostUsd, 0.7875);
    assert.equal(stepCost.cacheSavingsUsd, 0.1125);
  });

  it('computes totals, by_model (step-attributed), by_day, and cache_distribution rollups', () => {
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());

    assert.equal(analytics.totals.sessions, 8);
    assert.equal(analytics.totals.inputTokens, 188300);
    assert.equal(analytics.totals.cacheReadTokens, 430200);
    assert.equal(analytics.totals.outputTokens, 24620);
    assert.equal(analytics.totals.totalTokens, 643120);
    assert.equal(analytics.totals.corruptedLines, 2);
    assert.ok(analytics.totals.totalCostUsd > 0);
    assert.ok(analytics.totals.cacheSavingsUsd > 0);

    // 3 distinct models across fixtures (with conv-006 split across flash and neon-high)
    const modelNames = analytics.by_model.map((m) => m.model);
    assert.ok(modelNames.includes('gemini-4-neon-high'));
    assert.ok(modelNames.includes('gemini-2.5-pro'));
    assert.ok(modelNames.includes('gemini-2.5-flash'));

    // Verify sum of model tokens equals total tokens
    const modelTokenSum = analytics.by_model.reduce((acc, m) => acc + m.totalTokens, 0);
    assert.equal(modelTokenSum, analytics.totals.totalTokens);

    // 4 dated days + unknown for empty conv-008
    const days = analytics.by_day.map((d) => d.day);
    assert.ok(days.includes('2026-12-10'));
    assert.ok(days.includes('2026-12-11'));
    assert.ok(days.includes('2026-12-12'));
    assert.ok(days.includes('2026-12-13'));

    // Cache distribution buckets sum to 8 sessions
    const bucketSessionSum = analytics.cache_distribution.buckets.reduce((acc, b) => acc + b.count, 0);
    assert.equal(bucketSessionSum, 8);
  });

  it('filters and sorts sessions via querySessions', () => {
    const summaries = store.listSessionSummaries();

    const proOnly = querySessions(summaries, { model: 'gemini-2.5-pro' });
    assert.deepEqual(
      proOnly.map((s) => s.id).sort(),
      ['conv-003', 'conv-004']
    );

    const bigSessions = querySessions(summaries, { minTokens: 100000, sort: 'totalTokens', order: 'desc' });
    assert.deepEqual(
      bigSessions.map((s) => s.id),
      ['conv-002', 'conv-004']
    );

    const searchHit = querySessions(summaries, { search: 'conv-007' });
    assert.equal(searchHit.length, 1);
    assert.equal(searchHit[0].id, 'conv-007');
  });

  it('persists budgets and dynamically evaluates global and perModel alerts', async () => {
    const budgetsPath = path.join(tmpDir, 'budgets.json');
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());

    // Tight limits should trigger global + per-model alerts
    await saveBudgets(budgetsPath, {
      globalMaxTokens: 100_000,
      globalMaxCostUsd: 0.1,
      perModel: {
        'gemini-2.5-pro': { maxTokens: 50_000, maxCostUsd: 0.05 },
      },
    });

    const loaded = await loadBudgets(budgetsPath);
    assert.equal(loaded.globalMaxTokens, 100_000);
    assert.equal(loaded.perModel['gemini-2.5-pro'].maxTokens, 50_000);

    const alerts = evaluateAlerts(analytics, loaded);
    const alertIds = alerts.map((a) => a.id);
    assert.ok(alertIds.includes('global-tokens'));
    assert.ok(alertIds.includes('global-cost'));
    assert.ok(alertIds.includes('model-tokens:gemini-2.5-pro'));
    assert.ok(alertIds.includes('model-cost:gemini-2.5-pro'));

    // Generous limits should produce 0 alerts
    await saveBudgets(budgetsPath, {
      globalMaxTokens: 10_000_000,
      globalMaxCostUsd: 500,
      perModel: {},
    });
    const clearedAlerts = evaluateAlerts(analytics, await loadBudgets(budgetsPath));
    assert.equal(clearedAlerts.length, 0);
  });

  it('exports valid CSV with header row and JSON payload, and formats UI metrics', () => {
    const summaries = store.listSessionSummaries();
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());

    const csv = exportSessionsCsv(summaries);
    const csvLines = csv.trim().split('\n');
    assert.ok(csvLines[0].startsWith('id,day,startedAt,'));
    assert.equal(csvLines.length, 9); // 1 header + 8 sessions

    const jsonText = exportTelemetryJson({ sessions: summaries, analytics, alerts: [], budgets: {} });
    const parsed = JSON.parse(jsonText);
    assert.equal(parsed.sessions.length, 8);
    assert.equal(parsed.analytics.totals.totalTokens, 643120);

    assert.equal(formatTokens(643120), '643.1k');
    assert.equal(formatUsd(0.0055), '$0.0055');
    assert.equal(formatPercent(0.695), '69.5%');
  });
});
