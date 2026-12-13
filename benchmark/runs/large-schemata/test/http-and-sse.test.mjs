import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createTelemetryServer } from '../src/server/httpServer.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('HTTP routes, SSE broadcasts, and static UI asset checks', () => {
  let tmpDir;
  let app;
  let baseUrl;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-http-test-'));
    app = await createTelemetryServer({
      rootDir: FIXTURES_DIR,
      storePath: path.join(tmpDir, 'index.json'),
      budgetsPath: path.join(tmpDir, 'budgets.json'),
    });
    const bound = await app.listen(0, '127.0.0.1');
    baseUrl = bound.url;
  });

  after(async () => {
    if (app) {
      app.sse.closeAll();
      if (typeof app.server.closeAllConnections === 'function') {
        app.server.closeAllConnections();
      }
      await app.close();
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves dashboard HTML and modular CSS/JS static assets with HTTP 200 and proper Content-Type', async () => {
    const assetChecks = [
      { route: '/', expectedType: 'text/html', snippets: ['Antigravity Telemetry Studio', 'compareView', '/api/export?format=md'] },
      { route: '/styles.css', expectedType: 'text/css', snippets: ['--bg-canvas', '.view-tabs', '.compare-builder-grid'] },
      { route: '/js/app.mjs', expectedType: 'application/javascript', snippets: ['/api/events', '/api/compare/groups', 'renderComparisonBarChart'] },
      { route: '/js/charts.mjs', expectedType: 'application/javascript', snippets: ['renderDailyTokenChart', 'renderComparisonBarChart'] },
      { route: '/js/formatters.mjs', expectedType: 'application/javascript', snippets: ['formatTokens', 'buildComparisonMarkdown'] },
    ];

    for (const check of assetChecks) {
      const res = await fetch(`${baseUrl}${check.route}`);
      assert.equal(res.status, 200, `Expected 200 for ${check.route}`);
      const contentType = res.headers.get('content-type') || '';
      assert.ok(
        contentType.includes(check.expectedType),
        `Expected ${check.route} Content-Type to include ${check.expectedType}, got ${contentType}`
      );
      const body = await res.text();
      for (const snippet of check.snippets) {
        assert.ok(body.includes(snippet), `Expected ${check.route} body to contain ${snippet}`);
      }
    }
  });

  it('handles /api/health, /api/sessions, /api/sessions/:id, and /api/analytics', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.sessions, 8);

    const listRes = await fetch(`${baseUrl}/api/sessions?model=gemini-2.5-pro&sort=totalTokens&order=desc`);
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.deepEqual(
      list.sessions.map((s) => s.id),
      ['conv-004', 'conv-003']
    );

    const detailRes = await fetch(`${baseUrl}/api/sessions/conv-001`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.session.id, 'conv-001');
    assert.equal(detail.session.steps.length, 9);

    const missingRes = await fetch(`${baseUrl}/api/sessions/non-existent-id`);
    assert.equal(missingRes.status, 404);

    const analyticsRes = await fetch(`${baseUrl}/api/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json();
    assert.ok(analytics.totals);
    assert.ok(Array.isArray(analytics.by_model));
    assert.ok(Array.isArray(analytics.by_day));
    assert.ok(analytics.cache_distribution);
    assert.equal(analytics.totals.totalTokens, 643120);
  });

  it('persists budgets via POST /api/budgets and dynamically reflects them in GET /api/alerts', async () => {
    const postRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        globalMaxTokens: 200_000,
        globalMaxCostUsd: 50,
        perModel: { 'gemini-4-neon-high': { maxTokens: 100_000 } },
      }),
    });
    assert.equal(postRes.status, 200);
    const saved = await postRes.json();
    assert.equal(saved.globalMaxTokens, 200_000);

    const getBudgets = await (await fetch(`${baseUrl}/api/budgets`)).json();
    assert.equal(getBudgets.globalMaxTokens, 200_000);
    assert.equal(getBudgets.perModel['gemini-4-neon-high'].maxTokens, 100_000);

    const alertsRes = await fetch(`${baseUrl}/api/alerts`);
    assert.equal(alertsRes.status, 200);
    const { alerts } = await alertsRes.json();
    assert.ok(alerts.some((a) => a.id === 'global-tokens'));
    assert.ok(alerts.some((a) => a.id === 'model-tokens:gemini-4-neon-high'));

    // Raise limits and verify alerts clear
    await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ globalMaxTokens: 5_000_000, globalMaxCostUsd: 100, perModel: {} }),
    });
    const cleared = await (await fetch(`${baseUrl}/api/alerts`)).json();
    assert.equal(cleared.alerts.length, 0);
  });

  it('exports CSV, JSON, and Markdown via /api/export', async () => {
    const csvRes = await fetch(`${baseUrl}/api/export?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));
    const csvText = await csvRes.text();
    const lines = csvText.trim().split('\n');
    assert.ok(lines[0].startsWith('id,day,startedAt,'));
    assert.equal(lines.length, 9);

    const jsonRes = await fetch(`${baseUrl}/api/export?format=json`);
    assert.equal(jsonRes.status, 200);
    assert.ok((jsonRes.headers.get('content-type') || '').includes('application/json'));
    const exported = await jsonRes.json();
    assert.equal(exported.sessions.length, 8);
    assert.equal(exported.analytics.totals.sessions, 8);

    const mdRes = await fetch(`${baseUrl}/api/export?format=md`);
    assert.equal(mdRes.status, 200);
    assert.ok((mdRes.headers.get('content-type') || '').includes('text/markdown'));
    const mdText = await mdRes.text();
    assert.ok(mdText.includes('# '));
    assert.ok(mdText.includes('## Global Totals'));
    assert.ok(mdText.includes('## Per-Model Breakdown'));
    assert.ok(mdText.includes('gemini-4-neon-high'));
    assert.ok(mdText.includes('conv-001'));
    assert.ok(mdText.includes('conv-004'));
  });

  it('compares session groups via POST /api/compare/groups and returns 400 on <2 groups', async () => {
    const badRes = await fetch(`${baseUrl}/api/compare/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groups: [{ name: 'Single Group', sessionIds: ['conv-001'] }],
      }),
    });
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`${baseUrl}/api/compare/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groups: [
          { name: 'Control', sessionIds: ['conv-001', 'conv-005'] },
          { name: 'Treatment', sessionIds: ['conv-002', 'conv-004'] },
        ],
      }),
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.groups.length, 2);
    assert.equal(body.groups[0].name, 'Control');
    assert.equal(body.groups[0].sessions_count, 2);
    assert.equal(body.groups[1].name, 'Treatment');
    assert.equal(body.groups[1].sessions_count, 2);
    assert.equal(typeof body.groups[0].total_tokens, 'number');
    assert.equal(typeof body.groups[0].cost_usd, 'number');
    assert.equal(typeof body.groups[0].cache_hit_ratio, 'number');
    assert.ok(body.deltas);
    assert.equal(body.deltas.total_tokens.diff, body.groups[1].total_tokens - body.groups[0].total_tokens);
    assert.equal(typeof body.deltas.total_tokens.pct_change, 'number');
    assert.equal(typeof body.deltas.cost_usd.diff, 'number');
    assert.equal(typeof body.deltas.turns.diff, 'number');
    assert.equal(typeof body.deltas.cache_hit_ratio.diff, 'number');
  });

  it('streams initial connected event and reindex broadcast over SSE /api/events', async () => {
    const controller = new AbortController();
    let reader;

    try {
      const sseRes = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
      assert.equal(sseRes.status, 200);
      assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

      reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      async function readUntil(predicate) {
        const deadline = Date.now() + 5000;
        while (!predicate(buffer)) {
          if (Date.now() > deadline) {
            throw new Error(`Timed out waiting for SSE chunk. Buffer:\n${buffer}`);
          }
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
        }
      }

      // 1. Wait for initial connected event
      await readUntil((buf) => buf.includes('event: connected') && buf.includes('\n\n'));
      assert.ok(buffer.includes('"type":"connected"'));

      // 2. Trigger POST /api/reindex and confirm broadcast
      const reindexRes = await fetch(`${baseUrl}/api/reindex`, { method: 'POST' });
      assert.equal(reindexRes.status, 200);
      const reindexBody = await reindexRes.json();
      assert.equal(reindexBody.ok, true);
      assert.equal(reindexBody.indexed, 8);

      await readUntil((buf) => buf.includes('event: reindex') && buf.includes('"indexed":8'));
      assert.ok(buffer.includes('"type":"reindex"'));
    } finally {
      controller.abort();
      if (reader) {
        await reader.cancel().catch(() => {});
      }
    }
  });
});
