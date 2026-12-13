import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeAnalytics } from '../src/analytics.mjs';
import { calculateTokenCost, getModelPricing } from '../src/pricing.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

test('pricing computes known model costs, cache savings, and default fallback', () => {
  const neon = calculateTokenCost({
    model: 'gemini-4-neon-high',
    inputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 1_000_000,
  });
  assert.equal(neon.inputCostUsd, 2.5);
  assert.equal(neon.cacheReadCostUsd, 0.25);
  assert.equal(neon.outputCostUsd, 12.0);
  assert.equal(neon.totalCostUsd, 14.75);
  assert.equal(neon.cacheSavingsUsd, 2.25);

  const fallback = getModelPricing('unlisted-experimental-model');
  assert.equal(fallback.matched, false);
  assert.equal(fallback.model, 'default');
});

test('computeAnalytics rolls up totals, by_model, by_day, and cache_distribution accurately', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-analytics-'));
  try {
    const store = new TelemetryStore({
      rootDir: FIXTURES_ROOT,
      storePath: path.join(tmpDir, 'store.json'),
    });
    await store.sync();
    const analytics = computeAnalytics(store.getSessions());

    assert.equal(analytics.totals.sessions, 8);
    assert.equal(analytics.totals.activeSessions, 7);
    assert.equal(analytics.totals.corruptedLines, 2);
    assert.ok(analytics.totals.totalTokens > 0);
    assert.ok(analytics.totals.costUsd > 0);
    assert.ok(analytics.totals.cacheHitRate > 0.5 && analytics.totals.cacheHitRate < 1);

    const modelNames = analytics.by_model.map((m) => m.model).sort();
    assert.deepEqual(modelNames, [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-4-neon-high',
    ]);

    // Verify conv-006 multi-model attribution: flash appears in conv-005 and conv-006.
    const flash = analytics.by_model.find((m) => m.model === 'gemini-2.5-flash');
    assert.equal(flash.sessions, 2);
    assert.equal(flash.turns, 5);

    // Verify by_day covers 2026-12-10 through 2026-12-13 sorted ascending.
    assert.deepEqual(
      analytics.by_day.map((d) => d.day),
      ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'],
    );

    // Sum of by_model totalTokens equals grand totalTokens.
    const sumModelTokens = analytics.by_model.reduce((acc, m) => acc + m.totalTokens, 0);
    assert.equal(sumModelTokens, analytics.totals.totalTokens);

    // Cache distribution includes buckets and empty conv-008 counted in noPromptSessions.
    assert.equal(analytics.cache_distribution.noPromptSessions, 1);
    const bucketedSessions = analytics.cache_distribution.buckets.reduce(
      (acc, b) => acc + b.count,
      0,
    );
    assert.equal(bucketedSessions, 7);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TelemetryStore performs mtime-keyed incremental caching across syncs and reloads', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-store-'));
  try {
    const tempBrain = path.join(tmpDir, 'brain');
    const s1Logs = path.join(tempBrain, 's1', '.system_generated', 'logs');
    const s2Logs = path.join(tempBrain, 's2', '.system_generated', 'logs');
    await fs.mkdir(s1Logs, { recursive: true });
    await fs.mkdir(s2Logs, { recursive: true });

    const s1File = path.join(s1Logs, 'transcript.jsonl');
    const s2File = path.join(s2Logs, 'transcript.jsonl');
    await fs.writeFile(
      s1File,
      `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-10T10:00:00Z', model: 'gemini-2.5-flash', input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100 })}\n`,
      'utf8',
    );
    await fs.writeFile(
      s2File,
      `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-10T11:00:00Z', model: 'gemini-2.5-pro', input_tokens: 2000, cache_read_tokens: 500, output_tokens: 200 })}\n`,
      'utf8',
    );

    const storePath = path.join(tmpDir, 'index.json');
    const store1 = new TelemetryStore({ rootDir: tempBrain, storePath });

    const first = await store1.sync();
    assert.equal(first.total, 2);
    assert.equal(first.updated, 2);
    assert.equal(first.cached, 0);

    const second = await store1.sync();
    assert.equal(second.total, 2);
    assert.equal(second.updated, 0);
    assert.equal(second.cached, 2);

    // Fresh store instance reading persisted JSON index also hits cache.
    const store2 = new TelemetryStore({ rootDir: tempBrain, storePath });
    const reloaded = await store2.sync();
    assert.equal(reloaded.updated, 0);
    assert.equal(reloaded.cached, 2);

    // Mutate only s1 -> only s1 is re-parsed.
    await fs.appendFile(
      s1File,
      `${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-10T10:01:00Z', model: 'gemini-2.5-flash', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 50 })}\n`,
      'utf8',
    );
    const third = await store2.sync();
    assert.equal(third.updated, 1);
    assert.equal(third.cached, 1);
    assert.equal(store2.getSession('s1').totalTokens, 2_650);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
