import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildSummary, evaluateAlerts, formatSummaryTable, querySessions } from '../src/analytics.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('analytics', () => {
  let tmpDir;
  let store;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-analytics-test-'));
    store = new TelemetryStore({
      root: FIXTURES_ROOT,
      storePath: path.join(tmpDir, 'index.json')
    });
    await store.scan();
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('builds accurate totals, by_model, and by_day summary across fixtures', () => {
    const summary = buildSummary(store.getSessions());

    assert.equal(summary.totals.sessions, 8);
    assert.equal(summary.totals.turns, 27);
    assert.equal(summary.totals.input_tokens, 188300);
    assert.equal(summary.totals.cache_read_tokens, 430200);
    assert.equal(summary.totals.output_tokens, 24620);
    assert.equal(summary.totals.total_tokens, 643120);

    assert.deepEqual(Object.keys(summary.by_model), [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-4-neon-high'
    ]);
    assert.equal(summary.by_model['gemini-2.5-flash'].sessions, 2);
    assert.equal(summary.by_model['gemini-2.5-pro'].sessions, 2);
    assert.equal(summary.by_model['gemini-4-neon-high'].sessions, 4);

    assert.deepEqual(Object.keys(summary.by_day), [
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13'
    ]);
    assert.equal(summary.by_day['2026-12-10'].sessions, 2);
  });

  it('formats readable summary tables', () => {
    const table = formatSummaryTable(buildSummary(store.getSessions()));
    assert.match(table, /TOTALS/);
    assert.match(table, /BY MODEL/);
    assert.match(table, /BY DAY/);
    assert.match(table, /gemini-4-neon-high/);
    assert.match(table, /2026-12-10/);
  });

  it('evaluates alerts for default and custom thresholds', () => {
    const defaultAlerts = evaluateAlerts(store.getSessions());
    assert.equal(defaultAlerts.alerts.length, 1);
    assert.equal(defaultAlerts.alerts[0].id, 'conv-002');
    assert.equal(defaultAlerts.alerts[0].total_tokens, 264100);

    const customAlerts = evaluateAlerts(store.getSessions(), { maxTokens: 60000 });
    assert.deepEqual(
      customAlerts.alerts.map((a) => a.id),
      ['conv-002', 'conv-004', 'conv-007', 'conv-001']
    );
  });

  it('filters and sorts session summaries', () => {
    const summaries = store.getSessionSummaries();

    const byModel = querySessions(summaries, { model: 'gemini-2.5-pro', sort: 'total_tokens' });
    assert.deepEqual(
      byModel.map((s) => s.id),
      ['conv-004', 'conv-003']
    );

    const byMinTokens = querySessions(summaries, { minTokens: 100000, sort: 'duration_sec' });
    assert.deepEqual(
      byMinTokens.map((s) => s.id),
      ['conv-002', 'conv-004']
    );

    assert.throws(() => querySessions(summaries, { sort: 'invalid_col' }), /Invalid sort field/);
  });
});
