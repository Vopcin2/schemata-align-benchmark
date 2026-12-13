import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  buildComparisonMarkdown,
  formatDeltaPct,
  formatSignedPctPoints,
  formatSignedTokens,
  formatSignedUsd,
} from '../public/js/formatters.mjs';
import { computeAnalytics } from '../src/core/analytics.mjs';
import { compareSessionGroups } from '../src/core/compare.mjs';
import { exportComparisonMarkdown, exportTelemetryMarkdown } from '../src/core/exporter.mjs';
import { TelemetryStore } from '../src/core/store.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('A/B group comparison math and Markdown export', () => {
  let tmpDir;
  let store;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-compare-test-'));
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

  it('rejects fewer than 2 groups or invalid sessionIds with statusCode 400', () => {
    const sessions = store.getAllSessionsWithSteps();

    assert.throws(
      () => compareSessionGroups(sessions, [{ name: 'Only One', sessionIds: ['conv-001'] }]),
      (err) => err.statusCode === 400
    );

    assert.throws(
      () => compareSessionGroups(sessions, []),
      (err) => err.statusCode === 400
    );

    assert.throws(
      () =>
        compareSessionGroups(sessions, [
          { name: 'A', sessionIds: ['conv-001'] },
          { name: 'B', sessionIds: 'conv-002' },
        ]),
      (err) => err.statusCode === 400
    );
  });

  it('computes exact per-group aggregates and group[1] vs group[0] deltas on fixture sessions', () => {
    const sessions = store.getAllSessionsWithSteps();
    const s1 = store.getSession('conv-001');
    const s2 = store.getSession('conv-002');
    const s3 = store.getSession('conv-003');
    const s4 = store.getSession('conv-004');

    const result = compareSessionGroups(sessions, [
      { name: 'Baseline', sessionIds: ['conv-001', 'conv-003'] },
      { name: 'Variant', sessionIds: ['conv-002', 'conv-004'] },
    ]);

    assert.equal(result.groups.length, 2);
    const [gA, gB] = result.groups;

    assert.equal(gA.name, 'Baseline');
    assert.deepEqual(gA.sessionIds, ['conv-001', 'conv-003']);
    assert.equal(gA.sessions_count, 2);
    assert.equal(gA.turns, s1.turnCount + s3.turnCount);
    assert.equal(gA.input_tokens, s1.inputTokens + s3.inputTokens);
    assert.equal(gA.cache_read_tokens, s1.cacheReadTokens + s3.cacheReadTokens);
    assert.equal(gA.output_tokens, s1.outputTokens + s3.outputTokens);
    assert.equal(gA.total_tokens, s1.totalTokens + s3.totalTokens);

    assert.equal(gB.name, 'Variant');
    assert.equal(gB.sessions_count, 2);
    assert.equal(gB.total_tokens, s2.totalTokens + s4.totalTokens);
    assert.ok(gB.cache_hit_ratio >= 0 && gB.cache_hit_ratio <= 1);
    assert.ok(gB.cost_usd > 0);

    // Check delta math: group[1] - group[0]
    assert.equal(result.deltas.total_tokens.diff, gB.total_tokens - gA.total_tokens);
    assert.equal(
      result.deltas.total_tokens.pct_change,
      Math.round(((gB.total_tokens - gA.total_tokens) / gA.total_tokens) * 10000) / 100
    );
    assert.equal(result.deltas.turns.diff, gB.turns - gA.turns);
    assert.equal(result.deltas.input_tokens.diff, gB.input_tokens - gA.input_tokens);
    assert.equal(result.deltas.cache_read_tokens.diff, gB.cache_read_tokens - gA.cache_read_tokens);
    assert.equal(result.deltas.output_tokens.diff, gB.output_tokens - gA.output_tokens);
    assert.equal(
      result.deltas.cost_usd.diff,
      Math.round((gB.cost_usd - gA.cost_usd) * 1e6) / 1e6
    );
    assert.equal(
      result.deltas.cache_hit_ratio.diff,
      Math.round((gB.cache_hit_ratio - gA.cache_hit_ratio) * 10000) / 10000
    );
  });

  it('handles zero-baseline edge cases and 3+ groups cleanly', () => {
    const sessions = store.getAllSessionsWithSteps();
    const result = compareSessionGroups(sessions, [
      { name: 'Empty Group', sessionIds: ['conv-008'] },
      { name: 'Flash Group', sessionIds: ['conv-005'] },
      { name: 'Pro Group', sessionIds: ['conv-003'] },
    ]);

    assert.equal(result.groups.length, 3);
    assert.equal(result.groups[0].total_tokens, 0);
    assert.equal(result.deltas.total_tokens.diff, result.groups[1].total_tokens);
    assert.equal(result.deltas.total_tokens.pct_change, null);
    assert.equal(result.deltas.sessions_count.diff, 0);
    assert.equal(result.deltas.sessions_count.pct_change, 0);
  });

  it('renders telemetry Markdown report and comparison Markdown report with headings and tables', () => {
    const sessions = store.listSessionSummaries();
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());

    const telemetryMd = exportTelemetryMarkdown({ sessions, analytics, alerts: [] });
    assert.ok(telemetryMd.includes('# Antigravity Telemetry Report'));
    assert.ok(telemetryMd.includes('## Global Totals'));
    assert.ok(telemetryMd.includes('## Per-Model Breakdown'));
    assert.ok(telemetryMd.includes('## Sessions'));
    assert.ok(telemetryMd.includes('gemini-4-neon-high'));
    assert.ok(telemetryMd.includes('conv-001'));
    assert.ok(telemetryMd.includes('conv-008'));

    const comparison = compareSessionGroups(store.getAllSessionsWithSteps(), [
      { name: 'Arm Alpha', sessionIds: ['conv-001', 'conv-002'] },
      { name: 'Arm Beta', sessionIds: ['conv-003', 'conv-004'] },
      { name: 'Arm Gamma', sessionIds: ['conv-005'] },
    ]);
    const compareMd = exportComparisonMarkdown(comparison);
    assert.ok(compareMd.includes('# A/B Group Comparison Report'));
    assert.ok(compareMd.includes('Arm Alpha'));
    assert.ok(compareMd.includes('Arm Beta'));
    assert.ok(compareMd.includes('Arm Gamma'));
    assert.ok(compareMd.includes('## Deltas (Arm Beta vs Arm Alpha)'));
    assert.ok(compareMd.includes('| total_tokens |'));
    assert.ok(compareMd.includes('| cost_usd |'));

    // Also verify pure DOM-free client formatters
    assert.equal(formatDeltaPct(12.34), '+12.3%');
    assert.equal(formatDeltaPct(null), 'N/A');
    assert.equal(formatSignedTokens(-15000), '-15.0k');
    assert.equal(formatSignedUsd(0.025), '+$0.025');
    assert.equal(formatSignedPctPoints(0.052), '+5.2 pp');
    const clientMd = buildComparisonMarkdown(comparison);
    assert.ok(clientMd.includes('Arm Alpha'));
    assert.ok(clientMd.includes('Arm Beta'));
  });
});
