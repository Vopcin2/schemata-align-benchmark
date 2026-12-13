import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  compareSessions,
  evaluateAlerts,
  formatSessionsCsv,
  formatSummaryTable,
  querySessions,
  summarizeSessions,
} from '../src/analytics.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

describe('analytics', () => {
  let tempDir;
  let sessions;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-analytics-'));
    const store = new TelemetryStore({
      root: FIXTURES_ROOT,
      storePath: path.join(tempDir, 'index.json'),
    });
    await store.scan();
    sessions = store.getSessions();
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('computes totals, by_model, and by_day consistently', () => {
    const summary = summarizeSessions(sessions);

    assert.equal(summary.totals.sessions, 8);
    assert.equal(summary.totals.turns, 27);
    assert.equal(summary.totals.input_tokens, 188300);
    assert.equal(summary.totals.cache_read_tokens, 430200);
    assert.equal(summary.totals.output_tokens, 24620);
    assert.equal(summary.totals.total_tokens, 643120);

    // by_model sums must match totals even with multi-model conv-006
    const modelKeys = Object.keys(summary.by_model).sort();
    assert.deepEqual(modelKeys, ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-4-neon-high']);

    const modelTotalTokens = Object.values(summary.by_model).reduce(
      (sum, bucket) => sum + bucket.total_tokens,
      0,
    );
    const modelTotalTurns = Object.values(summary.by_model).reduce(
      (sum, bucket) => sum + bucket.turns,
      0,
    );
    assert.equal(modelTotalTokens, summary.totals.total_tokens);
    assert.equal(modelTotalTurns, summary.totals.turns);

    // conv-006 used both flash and neon-high
    assert.equal(summary.by_model['gemini-2.5-flash'].sessions, 2);
    assert.equal(summary.by_model['gemini-4-neon-high'].sessions, 4);

    // by_day should cover 4 dates and sum to totals
    assert.deepEqual(Object.keys(summary.by_day), [
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    const dayTotalTokens = Object.values(summary.by_day).reduce(
      (sum, bucket) => sum + bucket.total_tokens,
      0,
    );
    assert.equal(dayTotalTokens, summary.totals.total_tokens);
  });

  it('filters and sorts sessions and omits steps in list view', () => {
    const proSessions = querySessions(sessions, { model: 'gemini-2.5-pro' });
    assert.deepEqual(
      proSessions.map((s) => s.id),
      ['conv-003', 'conv-004'],
    );
    assert.equal('steps' in proSessions[0], false);

    const highTokenSorted = querySessions(sessions, {
      minTokens: 100000,
      sort: 'total_tokens',
    });
    assert.deepEqual(
      highTokenSorted.map((s) => s.id),
      ['conv-002', 'conv-004'],
    );

    const byDuration = querySessions(sessions, { sort: 'duration_sec' });
    assert.equal(byDuration[0].id, 'conv-002');
    assert.equal(byDuration[1].id, 'conv-004');

    assert.throws(() => querySessions(sessions, { sort: 'bad_field' }), RangeError);
    assert.throws(() => querySessions(sessions, { minTokens: 'abc' }), RangeError);
  });

  it('evaluates max-token alerts cleanly', () => {
    const defaultAlerts = evaluateAlerts(sessions);
    assert.equal(defaultAlerts.alerts.length, 1);
    assert.equal(defaultAlerts.alerts[0].id, 'conv-002');
    assert.equal(defaultAlerts.alerts[0].threshold, 150000);
    assert.equal(defaultAlerts.alerts[0].total_tokens, 264100);

    const lowerAlerts = evaluateAlerts(sessions, { maxTokens: 100000 });
    assert.deepEqual(
      lowerAlerts.alerts.map((a) => a.id),
      ['conv-002', 'conv-004'],
    );
  });

  it('renders plain text table summary', () => {
    const summary = summarizeSessions(sessions);
    const table = formatSummaryTable(summary);
    assert.match(table, /TOTALS/);
    assert.match(table, /BY MODEL/);
    assert.match(table, /BY DAY/);
    assert.match(table, /gemini-4-neon-high/);
    assert.match(table, /2026-12-10/);
  });

  it('compares two sessions with delta and pct_change including zero baselines', () => {
    const conv001 = sessions.find((s) => s.id === 'conv-001');
    const conv002 = sessions.find((s) => s.id === 'conv-002');
    const conv008 = sessions.find((s) => s.id === 'conv-008');

    const cmp = compareSessions(conv002, conv001);
    assert.equal(cmp.a.id, 'conv-002');
    assert.equal(cmp.b.id, 'conv-001');
    assert.deepEqual(cmp.delta, {
      input_tokens: 55400 - 16800,
      cache_read_tokens: 199500 - 41700,
      output_tokens: 9200 - 2520,
      total_tokens: 264100 - 61020,
      turns: 6 - 4,
      cache_hit_ratio: 0.0699,
    });
    assert.deepEqual(cmp.pct_change, {
      input_tokens: 229.76,
      cache_read_tokens: 378.42,
      output_tokens: 265.08,
      total_tokens: 332.81,
      turns: 50,
    });

    const vsEmpty = compareSessions(conv001, conv008);
    assert.equal(vsEmpty.delta.total_tokens, 61020);
    assert.equal(vsEmpty.pct_change.total_tokens, null);
    assert.equal(vsEmpty.pct_change.turns, null);

    const emptySelf = compareSessions(conv008, conv008);
    assert.equal(emptySelf.pct_change.total_tokens, 0);
    assert.equal(emptySelf.delta.cache_hit_ratio, 0);
  });

  it('formats sessions as CSV with header row and escaped cells', () => {
    const filtered = querySessions(sessions, { model: 'gemini-2.5-flash' });
    const csv = formatSessionsCsv(filtered);
    const lines = csv.split('\n');
    assert.equal(lines.length, 3);
    assert.equal(
      lines[0],
      'id,turns,input_tokens,cache_read_tokens,output_tokens,total_tokens,cache_hit_ratio,models,skipped_lines,duration_sec,created_at',
    );
    assert.match(lines[1], /^conv-005,4,/);
    assert.match(lines[2], /^conv-006,2,.*gemini-2\.5-flash;gemini-4-neon-high/);
  });
});
