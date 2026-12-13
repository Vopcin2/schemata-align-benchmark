import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateAlerts, normalizeBudgets } from '../src/alerts.mjs';
import { computeAnalytics } from '../src/analytics.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('Budgets & Alert Evaluation', () => {
  it('normalizes budgets cleanly and evaluates global + perModel warning and critical alerts', () => {
    const analytics = {
      totals: {
        total_tokens: 500_000,
        estimated_cost_usd: 2.5
      },
      by_model: [
        { model: 'gemini-4-neon-high', total_tokens: 350_000, estimated_cost_usd: 1.9 },
        { model: 'gemini-2.5-pro', total_tokens: 150_000, estimated_cost_usd: 0.6 }
      ]
    };

    const budgets = normalizeBudgets({
      globalMaxTokens: 400_000, // critical (125%)
      globalMaxCostUsd: 3.0,    // warning (83.3%)
      perModel: {
        'gemini-4-neon-high': { maxTokens: 300_000, maxCostUsd: 1.5 }, // both critical
        'gemini-2.5-pro': { maxTokens: 500_000, maxCostUsd: 5.0 }      // healthy
      }
    });

    const alerts = evaluateAlerts(analytics, budgets);
    assert.equal(alerts.length, 4);
    assert.equal(alerts.filter((a) => a.severity === 'critical').length, 3);
    assert.equal(alerts.filter((a) => a.severity === 'warning').length, 1);
    assert.ok(alerts.some((a) => a.id === 'global:tokens' && a.severity === 'critical'));
    assert.ok(alerts.some((a) => a.id === 'global:cost_usd' && a.severity === 'warning'));
    assert.ok(alerts.some((a) => a.id === 'model:gemini-4-neon-high:tokens' && a.severity === 'critical'));
    assert.ok(alerts.some((a) => a.id === 'model:gemini-4-neon-high:cost_usd' && a.severity === 'critical'));
  });

  it('persists custom budgets to disk and reloads them cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-budgets-'));
    const storePath = path.join(tmpDir, 'store.json');
    try {
      const store1 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });
      await store1.reindex();
      await store1.saveBudgets({
        globalMaxTokens: 100_000,
        globalMaxCostUsd: 0.1,
        perModel: { 'gemini-2.5-pro': { maxTokens: 50_000 } }
      });

      const store2 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });
      await store2.load();
      const loaded = store2.getBudgets();
      assert.equal(loaded.globalMaxTokens, 100_000);
      assert.equal(loaded.globalMaxCostUsd, 0.1);
      assert.equal(loaded.perModel['gemini-2.5-pro'].maxTokens, 50_000);

      const alerts = evaluateAlerts(computeAnalytics(store2.getSessions()), loaded);
      assert.ok(alerts.length >= 3);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
