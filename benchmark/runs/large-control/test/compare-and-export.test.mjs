import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { renderGroupComparisonSvg } from '../public/js/charts.js';
import {
  formatGroupComparisonMarkdown,
  formatPctChange,
  formatSignedDelta,
} from '../public/js/formatters.js';
import { compareGroups, computeMetricDelta } from '../src/compare.mjs';
import { parseCliArgs } from '../src/config.mjs';
import { createTelemetryServer } from '../src/server.mjs';
import { TelemetryService } from '../src/service.mjs';

const execFileAsync = promisify(execFile);
const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CLI_PATH = path.resolve('bin', 'cli.mjs');

async function startTestServer() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-v2-'));
  const service = new TelemetryService({
    rootDir: FIXTURES_ROOT,
    storePath: path.join(tmpDir, 'store.json'),
    heartbeatMs: 0,
  });
  await service.init();
  const server = createTelemetryServer(service);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const cleanup = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  };

  return { baseUrl, server, service, cleanup };
}

test('compareGroups computes exact per-group aggregates, deltas, and edge cases', () => {
  const sessions = [
    {
      id: 's-1',
      turnCount: 4,
      inputTokens: 1000,
      cacheReadTokens: 1000,
      outputTokens: 500,
      totalTokens: 2500,
      costUsd: 0.02,
    },
    {
      id: 's-2',
      turnCount: 6,
      inputTokens: 1000,
      cacheReadTokens: 3000,
      outputTokens: 500,
      totalTokens: 4500,
      costUsd: 0.03,
    },
    {
      id: 's-3',
      turnCount: 5,
      inputTokens: 500,
      cacheReadTokens: 3500,
      outputTokens: 1000,
      totalTokens: 5000,
      costUsd: 0.025,
    },
  ];

  const result = compareGroups(sessions, [
    { name: 'Control', sessionIds: ['s-1', 's-2', 's-1'] }, // duplicate s-1 deduplicated
    { name: 'Treatment', sessionIds: ['s-3', 'missing-id'] },
  ]);

  assert.equal(result.groups.length, 2);

  const [control, treatment] = result.groups;
  assert.deepEqual(control, {
    name: 'Control',
    sessionIds: ['s-1', 's-2'],
    sessions_count: 2,
    turns: 10,
    input_tokens: 2000,
    cache_read_tokens: 4000,
    output_tokens: 1000,
    total_tokens: 7000,
    cost_usd: 0.05,
    cache_hit_ratio: 0.6667,
  });

  assert.deepEqual(treatment, {
    name: 'Treatment',
    sessionIds: ['s-3', 'missing-id'],
    sessions_count: 1,
    turns: 5,
    input_tokens: 500,
    cache_read_tokens: 3500,
    output_tokens: 1000,
    total_tokens: 5000,
    cost_usd: 0.025,
    cache_hit_ratio: 0.875,
  });

  assert.equal(result.deltas.baseline, 'Control');
  assert.equal(result.deltas.target, 'Treatment');
  assert.deepEqual(result.deltas.sessions_count, { diff: -1, pct_change: -50 });
  assert.deepEqual(result.deltas.turns, { diff: -5, pct_change: -50 });
  assert.deepEqual(result.deltas.input_tokens, { diff: -1500, pct_change: -75 });
  assert.deepEqual(result.deltas.cache_read_tokens, { diff: -500, pct_change: -12.5 });
  assert.deepEqual(result.deltas.output_tokens, { diff: 0, pct_change: 0 });
  assert.deepEqual(result.deltas.total_tokens, { diff: -2000, pct_change: -28.57 });
  assert.deepEqual(result.deltas.cost_usd, { diff: -0.025, pct_change: -50 });
  assert.deepEqual(result.deltas.cache_hit_ratio, { diff: 0.2083, pct_change: 31.24 });

  // Zero-baseline edge cases
  assert.deepEqual(computeMetricDelta(0, 0), { diff: 0, pct_change: 0 });
  assert.deepEqual(computeMetricDelta(0, 150), { diff: 150, pct_change: null });

  // Validation errors -> statusCode 400
  assert.throws(
    () => compareGroups(sessions, [{ name: 'OnlyOne', sessionIds: ['s-1'] }]),
    (err) => err.statusCode === 400,
  );
  assert.throws(
    () => compareGroups(sessions, null),
    (err) => err.statusCode === 400,
  );
  assert.throws(
    () =>
      compareGroups(sessions, [
        { name: '', sessionIds: ['s-1'] },
        { name: 'B', sessionIds: ['s-2'] },
      ]),
    (err) => err.statusCode === 400,
  );
});

test('POST /api/compare/groups and GET /api/export?format=md satisfy v2 HTTP contracts', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    // 400 when fewer than 2 groups
    const badRes = await fetch(`${baseUrl}/api/compare/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groups: [{ name: 'Single', sessionIds: ['conv-001'] }],
      }),
    });
    assert.equal(badRes.status, 400);

    // 200 valid 2-group comparison against fixtures
    const cmpRes = await fetch(`${baseUrl}/api/compare/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groups: [
          { name: 'Baseline', sessionIds: ['conv-001', 'conv-002', 'conv-003'] },
          { name: 'Variant', sessionIds: ['conv-004', 'conv-005', 'conv-006'] },
        ],
      }),
    });
    assert.equal(cmpRes.status, 200);
    const cmp = await cmpRes.json();
    assert.equal(cmp.groups.length, 2);
    assert.equal(cmp.groups[0].name, 'Baseline');
    assert.equal(cmp.groups[0].sessions_count, 3);
    assert.equal(cmp.groups[1].name, 'Variant');
    assert.equal(cmp.groups[1].sessions_count, 3);

    for (const g of cmp.groups) {
      assert.equal(
        g.total_tokens,
        g.input_tokens + g.cache_read_tokens + g.output_tokens,
      );
      assert.ok(g.turns > 0);
      assert.ok(g.cost_usd > 0);
      assert.ok(g.cache_hit_ratio >= 0 && g.cache_hit_ratio <= 1);
    }

    assert.equal(
      cmp.deltas.total_tokens.diff,
      cmp.groups[1].total_tokens - cmp.groups[0].total_tokens,
    );
    assert.equal(typeof cmp.deltas.total_tokens.pct_change, 'number');
    assert.equal(typeof cmp.deltas.cost_usd.diff, 'number');
    assert.equal(typeof cmp.deltas.turns.diff, 'number');
    assert.equal(typeof cmp.deltas.cache_hit_ratio.diff, 'number');

    // GET /api/export?format=md
    const mdRes = await fetch(`${baseUrl}/api/export?format=md`);
    assert.equal(mdRes.status, 200);
    assert.match(mdRes.headers.get('content-type') || '', /text\/markdown/i);
    const mdText = await mdRes.text();
    assert.match(mdText, /^# /m);
    assert.match(mdText, /## Global Totals/);
    assert.match(mdText, /## Model Breakdown/);
    assert.match(mdText, /## Sessions Summary/);
    assert.match(mdText, /gemini-4-neon-high/);
    assert.match(mdText, /gemini-2\.5-pro/);
    assert.match(mdText, /gemini-2\.5-flash/);
    for (let i = 1; i <= 8; i += 1) {
      assert.ok(mdText.includes(`conv-00${i}`), `Expected conv-00${i} in Markdown export`);
    }

    // All static UI assets return 200 with proper Content-Type and A/B Comparison markup
    const assetChecks = [
      ['/', /text\/html/i],
      ['/styles/main.css', /text\/css/i],
      ['/js/app.js', /javascript/i],
      ['/js/api.js', /javascript/i],
      ['/js/charts.js', /javascript/i],
      ['/js/formatters.js', /javascript/i],
    ];
    for (const [route, expectedType] of assetChecks) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(res.headers.get('content-type') || '', expectedType);
      const body = await res.text();
      if (route === '/') {
        assert.match(body, /A\/B Comparison/);
        assert.match(body, /btn-export-md/);
      }
    }
  } finally {
    await cleanup();
  }
});

test('CLI compare-groups loads spec, writes --out Markdown report, and prints summary to stdout', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-cli-cmp-'));
  const storePath = path.join(tmpDir, 'store.json');
  const specPath = path.join(tmpDir, 'groups-spec.json');
  const outPath = path.join(tmpDir, 'reports', 'comparison.md');

  const parsed = parseCliArgs([
    'compare-groups',
    '--spec',
    specPath,
    '--root',
    FIXTURES_ROOT,
    '--store',
    storePath,
    '--out',
    outPath,
  ]);
  assert.equal(parsed.command, 'compare-groups');
  assert.equal(parsed.spec, specPath);
  assert.equal(parsed.out, outPath);

  try {
    await fs.writeFile(
      specPath,
      JSON.stringify(
        {
          groups: [
            { name: 'Alpha Baseline', sessionIds: ['conv-001', 'conv-002'] },
            { name: 'Beta Variant', sessionIds: ['conv-004', 'conv-005'] },
            { name: 'Gamma Extra', sessionIds: ['conv-006', 'conv-007'] },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    const { stdout } = await execFileAsync(process.execPath, [
      CLI_PATH,
      'compare-groups',
      '--spec',
      specPath,
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--out',
      outPath,
    ]);

    assert.match(stdout, /# A\/B Group Telemetry Comparison/);
    assert.ok(stdout.includes('Alpha Baseline'));
    assert.ok(stdout.includes('Beta Variant'));
    assert.ok(stdout.includes('Gamma Extra'));
    assert.match(stdout, /## Deltas \(Beta Variant vs Alpha Baseline\)/);

    const writtenMd = await fs.readFile(outPath, 'utf8');
    assert.ok(writtenMd.includes('Alpha Baseline'));
    assert.ok(writtenMd.includes('Beta Variant'));
    assert.ok(writtenMd.includes('Gamma Extra'));
    assert.match(writtenMd, /\| Metric \| Alpha Baseline \| Beta Variant \| Diff \| % Change \|/);
    assert.match(writtenMd, /Total Tokens/);
    assert.match(writtenMd, /Cost \(USD\)/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('pure DOM-free v2 UI helpers render comparison SVG and Markdown safely', () => {
  assert.equal(formatPctChange(12.345), '+12.3%');
  assert.equal(formatPctChange(-5), '-5.0%');
  assert.equal(formatPctChange(null), 'N/A');
  assert.equal(formatSignedDelta(-2500, 'tokens'), '-2,500');
  assert.equal(formatSignedDelta(0.05, 'usd'), '+$0.050');
  assert.equal(formatSignedDelta(0.125, 'rate'), '+12.5 pp');

  const sample = {
    groups: [
      {
        name: 'Group A',
        sessionIds: ['conv-001'],
        sessions_count: 1,
        turns: 3,
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 500,
        total_tokens: 3500,
        cost_usd: 0.01,
        cache_hit_ratio: 0.6667,
      },
      {
        name: 'Group B',
        sessionIds: ['conv-002'],
        sessions_count: 1,
        turns: 4,
        input_tokens: 800,
        cache_read_tokens: 3200,
        output_tokens: 600,
        total_tokens: 4600,
        cost_usd: 0.012,
        cache_hit_ratio: 0.8,
      },
    ],
    deltas: {
      baseline: 'Group A',
      target: 'Group B',
      sessions_count: { diff: 0, pct_change: 0 },
      turns: { diff: 1, pct_change: 33.33 },
      input_tokens: { diff: -200, pct_change: -20 },
      cache_read_tokens: { diff: 1200, pct_change: 60 },
      output_tokens: { diff: 100, pct_change: 20 },
      total_tokens: { diff: 1100, pct_change: 31.43 },
      cost_usd: { diff: 0.002, pct_change: 20 },
      cache_hit_ratio: { diff: 0.1333, pct_change: 19.99 },
    },
  };

  const svg = renderGroupComparisonSvg(sample.groups);
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes('Group A'));
  assert.ok(svg.includes('Group B'));

  const md = formatGroupComparisonMarkdown(sample);
  assert.match(md, /^# A\/B Group Telemetry Comparison/);
  assert.ok(md.includes('Group A'));
  assert.ok(md.includes('Group B'));
  assert.ok(md.includes('## Deltas (Group B vs Group A)'));
});
