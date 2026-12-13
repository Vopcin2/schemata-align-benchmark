import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateAlerts, normalizeBudgets } from '../src/alerts.mjs';
import { computeAnalytics } from '../src/analytics.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

test('normalizeBudgets validates thresholds and rejects invalid inputs', () => {
  const valid = normalizeBudgets({
    globalMaxTokens: 500_000,
    globalMaxCostUsd: 1.5,
    perModel: {
      'gemini-4-neon-high': { maxTokens: 200_000, maxCostUsd: 0.75 },
    },
  });
  assert.equal(valid.globalMaxTokens, 500_000);
  assert.equal(valid.globalMaxCostUsd, 1.5);
  assert.equal(valid.perModel['gemini-4-neon-high'].maxTokens, 200_000);

  assert.throws(
    () => normalizeBudgets({ globalMaxTokens: -10 }),
    (err) => err.statusCode === 400,
  );
  assert.throws(
    () => normalizeBudgets({ globalMaxCostUsd: 'not-a-number' }),
    (err) => err.statusCode === 400,
  );
});

test('evaluateAlerts emits global and per-model threshold breaches dynamically', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-alerts-'));
  try {
    const storePath = path.join(tmpDir, 'store.json');
    const store = new TelemetryStore({ rootDir: FIXTURES_ROOT, storePath });
    await store.sync();
    const analytics = computeAnalytics(store.getSessions());

    // Default null budgets produce zero alerts.
    assert.deepEqual(evaluateAlerts(analytics, store.getBudgets()), []);

    // Generous limits produce zero alerts.
    await store.setBudgets({
      globalMaxTokens: 10_000_000,
      globalMaxCostUsd: 100,
      perModel: {
        'gemini-4-neon-high': { maxTokens: 5_000_000, maxCostUsd: 50 },
      },
    });
    assert.deepEqual(evaluateAlerts(analytics, store.getBudgets()), []);

    // Tight limits trigger global and per-model alerts and persist across reloads.
    await store.setBudgets({
      globalMaxTokens: 100_000,
      globalMaxCostUsd: 0.05,
      perModel: {
        'gemini-4-neon-high': { maxTokens: 50_000, maxCostUsd: 0.01 },
        'gemini-2.5-pro': { maxTokens: 10_000, maxCostUsd: 5.0 },
      },
    });

    const reloaded = new TelemetryStore({ rootDir: FIXTURES_ROOT, storePath });
    await reloaded.load();
    const persistedBudgets = reloaded.getBudgets();
    assert.equal(persistedBudgets.globalMaxTokens, 100_000);
    assert.equal(persistedBudgets.perModel['gemini-4-neon-high'].maxCostUsd, 0.01);

    const alerts = evaluateAlerts(analytics, persistedBudgets);
    assert.equal(alerts.length, 5);
    assert.ok(alerts.some((a) => a.scope === 'global' && a.metric === 'tokens'));
    assert.ok(alerts.some((a) => a.scope === 'global' && a.metric === 'costUsd'));
    assert.ok(
      alerts.some(
        (a) => a.scope === 'model' && a.model === 'gemini-4-neon-high' && a.metric === 'tokens',
      ),
    );
    assert.ok(
      alerts.some(
        (a) => a.scope === 'model' && a.model === 'gemini-4-neon-high' && a.metric === 'costUsd',
      ),
    );
    assert.ok(
      alerts.some(
        (a) => a.scope === 'model' && a.model === 'gemini-2.5-pro' && a.metric === 'tokens',
      ),
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
