import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { evaluateAlerts } from '../src/analytics.mjs';
import {
  BudgetStore,
  deriveBudgetPath,
  estimateSessionCostUsd,
  getSessionModelUsage,
  validateBudgets,
} from '../src/budgets.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

describe('budgets and dynamic alerts', () => {
  let tempDir;
  let storePath;
  let sessions;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-budgets-'));
    storePath = path.join(tempDir, 'index.json');
    const store = new TelemetryStore({ root: FIXTURES_ROOT, storePath });
    await store.scan();
    sessions = store.getSessions();
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('validates budget payloads and rejects invalid values', () => {
    const normalized = validateBudgets({
      globalMaxTokens: 100000,
      globalMaxCostUsd: 0.25,
      perModel: {
        'gemini-2.5-flash': { maxTokens: 20000, maxCostUsd: 0.01 },
      },
    });
    assert.deepEqual(normalized, {
      globalMaxTokens: 100000,
      globalMaxCostUsd: 0.25,
      perModel: {
        'gemini-2.5-flash': { maxTokens: 20000, maxCostUsd: 0.01 },
      },
    });

    assert.deepEqual(validateBudgets({ globalMaxTokens: null }), { perModel: {} });
    assert.throws(() => validateBudgets(null), RangeError);
    assert.throws(() => validateBudgets({ globalMaxTokens: -1 }), RangeError);
    assert.throws(() => validateBudgets({ globalMaxCostUsd: '0.5' }), RangeError);
    assert.throws(() => validateBudgets({ perModel: [] }), RangeError);
    assert.throws(
      () => validateBudgets({ perModel: { 'gemini-2.5-flash': { maxTokens: -5 } } }),
      RangeError,
    );
  });

  it('persists budgets.json next to the index store and reloads across instances', async () => {
    const budgetStore = new BudgetStore({ storePath });
    assert.equal(budgetStore.budgetPath, deriveBudgetPath(storePath));
    assert.equal(path.dirname(budgetStore.budgetPath), path.dirname(storePath));

    const initial = await budgetStore.get();
    assert.deepEqual(initial, { perModel: {} });

    const saved = await budgetStore.save({
      globalMaxTokens: 60000,
      globalMaxCostUsd: 0.2,
      perModel: {
        'gemini-2.5-pro': { maxTokens: 50000 },
      },
    });
    assert.equal(saved.globalMaxTokens, 60000);

    const rawOnDisk = JSON.parse(await readFile(budgetStore.budgetPath, 'utf8'));
    assert.deepEqual(rawOnDisk, saved);

    const secondInstance = new BudgetStore({ storePath });
    const reloaded = await secondInstance.get();
    assert.deepEqual(reloaded, saved);
  });

  it('computes per-model and session USD costs accurately', () => {
    const conv002 = sessions.find((s) => s.id === 'conv-002');
    const conv006 = sessions.find((s) => s.id === 'conv-006');
    const conv008 = sessions.find((s) => s.id === 'conv-008');

    const cost002 = estimateSessionCostUsd(conv002);
    assert.ok(cost002 > 0.35 && cost002 < 0.45);

    const usage006 = getSessionModelUsage(conv006);
    assert.equal(usage006.get('gemini-2.5-flash').total_tokens, 11430);
    assert.equal(usage006.get('gemini-4-neon-high').total_tokens, 13460);
    assert.ok(usage006.get('gemini-4-neon-high').cost_usd > usage006.get('gemini-2.5-flash').cost_usd);

    assert.equal(estimateSessionCostUsd(conv008), 0);
  });

  it('evaluates global cost and per-model budgets in addition to defaults', () => {
    const { alerts } = evaluateAlerts(sessions, {
      budgets: {
        globalMaxCostUsd: 0.15,
        perModel: {
          'gemini-2.5-flash': { maxTokens: 10000 },
          'gemini-2.5-pro': { maxCostUsd: 0.08 },
        },
      },
    });

    const defaultMaxTokenAlerts = alerts.filter((a) => a.rule === 'max_tokens');
    assert.deepEqual(
      defaultMaxTokenAlerts.map((a) => a.id),
      ['conv-002'],
    );

    const globalCostAlerts = alerts.filter((a) => a.rule === 'global_max_cost_usd');
    assert.ok(globalCostAlerts.some((a) => a.id === 'conv-002'));

    const flashTokenAlerts = alerts.filter(
      (a) => a.rule === 'model_max_tokens' && a.model === 'gemini-2.5-flash',
    );
    assert.deepEqual(
      flashTokenAlerts.map((a) => a.id),
      ['conv-005', 'conv-006'],
    );

    const proCostAlerts = alerts.filter(
      (a) => a.rule === 'model_max_cost_usd' && a.model === 'gemini-2.5-pro',
    );
    assert.deepEqual(
      proCostAlerts.map((a) => a.id),
      ['conv-004'],
    );
  });
});
