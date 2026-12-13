import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  renderCacheBreakdownSvg,
  renderDailyTokensSvg,
  renderModelBreakdownSvg,
} from '../public/js/charts.js';
import {
  escapeHtml,
  formatDuration,
  formatPercent,
  formatTokens,
  formatUsd,
} from '../public/js/formatters.js';
import { DEFAULT_PORT, DEFAULT_ROOT_DIR, parseCliArgs } from '../src/config.mjs';
import { TelemetryStore } from '../src/store.mjs';

const execFileAsync = promisify(execFile);
const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CLI_PATH = path.resolve('bin', 'cli.mjs');

test('parseCliArgs honors env fallback, default root, and default port 3840', () => {
  const defaults = parseCliArgs([], {});
  assert.equal(defaults.command, 'serve');
  assert.equal(defaults.port, DEFAULT_PORT);
  assert.equal(defaults.port, 3840);
  assert.equal(defaults.root, DEFAULT_ROOT_DIR);

  const fromEnv = parseCliArgs(['scan'], {
    ANTIGRAVITY_BRAIN_DIR: 'D:\\custom\\brain',
  });
  assert.equal(fromEnv.command, 'scan');
  assert.equal(fromEnv.root, 'D:\\custom\\brain');
});

test('CLI commands scan, summary, and alerts run cleanly against fixtures', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-cli-'));
  const storePath = path.join(tmpDir, 'cli-store.json');

  try {
    const scanOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--json',
    ]);
    const scanJson = JSON.parse(scanOut.stdout);
    assert.equal(scanJson.ok, true);
    assert.equal(scanJson.total, 8);
    assert.equal(scanJson.updated, 8);

    const summaryOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--json',
    ]);
    const summaryJson = JSON.parse(summaryOut.stdout);
    assert.equal(summaryJson.totals.sessions, 8);
    assert.equal(summaryJson.by_model.length, 3);

    // Persist a tight budget and check `alerts` command.
    const store = new TelemetryStore({ rootDir: FIXTURES_ROOT, storePath });
    await store.load();
    await store.setBudgets({ globalMaxTokens: 1000, globalMaxCostUsd: null, perModel: {} });

    const alertsOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'alerts',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--json',
    ]);
    const alertsJson = JSON.parse(alertsOut.stdout);
    assert.equal(alertsJson.alerts.length, 1);
    assert.equal(alertsJson.alerts[0].scope, 'global');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('pure DOM-free UI helpers and SVG builders produce valid output', () => {
  assert.equal(formatTokens(1_500_000), '1.50M');
  assert.equal(formatTokens(25_400), '25.4k');
  assert.equal(formatUsd(0.0042), '$0.0042');
  assert.equal(formatPercent(0.752), '75.2%');
  assert.equal(formatDuration(125_000), '2m 5s');
  assert.equal(escapeHtml('<script>"&"'), '&lt;script&gt;&quot;&amp;&quot;');

  const daySvg = renderDailyTokensSvg([
    {
      day: '2026-12-10',
      inputTokens: 1000,
      cacheReadTokens: 2000,
      outputTokens: 500,
      totalTokens: 3500,
      costUsd: 0.01,
    },
  ]);
  assert.match(daySvg, /^<svg /);

  const modelSvg = renderModelBreakdownSvg([
    {
      model: 'gemini-4-neon-high',
      inputTokens: 1000,
      cacheReadTokens: 2000,
      outputTokens: 500,
      totalTokens: 3500,
      costUsd: 0.01,
    },
  ]);
  assert.match(modelSvg, /^<svg /);

  const cacheSvg = renderCacheBreakdownSvg({
    cacheHitRate: 0.72,
    cacheSavingsUsd: 0.12,
    buckets: [{ label: '50-75%', count: 3 }],
  });
  assert.match(cacheSvg, /<svg /);
});
