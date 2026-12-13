import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  buildSummary,
  computeAlerts,
  filterAndSortSessions,
  formatSummaryTable,
} from '../src/analytics.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('analytics', () => {
  let tempDir;
  let sessions;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-analytics-test-'));
    const store = new TelemetryStore({
      rootDir: FIXTURES_ROOT,
      storePath: path.join(tempDir, 'index.json'),
    });
    await store.scan();
    sessions = store.getSessions();
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('builds accurate totals, by_model, and by_day summary', () => {
    const summary = buildSummary(sessions);

    assert.equal(summary.totals.sessions, 8);
    assert.equal(summary.totals.turns, 27);
    assert.equal(
      summary.totals.total_tokens,
      summary.totals.input_tokens +
        summary.totals.cache_read_tokens +
        summary.totals.output_tokens,
    );

    // Three distinct models exist in fixtures
    assert.deepEqual(Object.keys(summary.by_model).sort(), [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-4-neon-high',
    ]);
    // conv-006 uses both flash and neon-high
    assert.equal(summary.by_model['gemini-2.5-flash'].sessions, 2);
    assert.equal(summary.by_model['gemini-2.5-flash'].turns, 5);
    assert.equal(summary.by_model['gemini-4-neon-high'].sessions, 4);
    assert.equal(summary.by_model['gemini-4-neon-high'].turns, 14);
    assert.equal(summary.by_model['gemini-2.5-pro'].sessions, 2);
    assert.equal(summary.by_model['gemini-2.5-pro'].turns, 8);

    // Sum of by_model turns equals total turns
    const modelTurns = Object.values(summary.by_model).reduce((acc, m) => acc + m.turns, 0);
    assert.equal(modelTurns, summary.totals.turns);

    // Days span 2026-12-10 through 2026-12-13
    assert.deepEqual(Object.keys(summary.by_day), [
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    assert.equal(summary.by_day['2026-12-10'].sessions, 2);
    assert.equal(summary.by_day['2026-12-13'].sessions, 1);

    const table = formatSummaryTable(summary);
    assert.match(table, /TOTALS/);
    assert.match(table, /BY MODEL/);
    assert.match(table, /BY DAY/);
    assert.match(table, /gemini-4-neon-high/);
  });

  it('filters by model and minTokens and sorts by allowed fields', () => {
    const proOnly = filterAndSortSessions(sessions, {
      model: 'gemini-2.5-pro',
      sort: 'total_tokens',
    });
    assert.deepEqual(
      proOnly.map((s) => s.id),
      ['conv-004', 'conv-003'],
    );
    assert.equal(proOnly[0].steps, undefined);

    const heavy = filterAndSortSessions(sessions, {
      minTokens: 100000,
      sort: 'turns',
    });
    assert.deepEqual(
      heavy.map((s) => s.id),
      ['conv-002', 'conv-004'],
    );
  });

  it('computes alerts for sessions exceeding token threshold', () => {
    const defaultAlerts = computeAlerts(sessions);
    assert.equal(defaultAlerts.alerts.length, 1);
    assert.equal(defaultAlerts.alerts[0].id, 'conv-002');
    assert.equal(defaultAlerts.alerts[0].total_tokens, 264100);
    assert.equal(defaultAlerts.alerts[0].threshold, 150000);

    const strictAlerts = computeAlerts(sessions, { maxTokens: 60000 });
    assert.deepEqual(
      strictAlerts.alerts.map((a) => a.id),
      ['conv-002', 'conv-004', 'conv-007', 'conv-001'],
    );
  });
});
