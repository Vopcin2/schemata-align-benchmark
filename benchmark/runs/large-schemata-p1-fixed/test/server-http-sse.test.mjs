import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startTelemetryServer } from '../src/server.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('HTTP API, Static Assets & SSE Server', () => {
  let tmpDir;
  let storePath;
  let ctx;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-http-'));
    storePath = path.join(tmpDir, 'index.json');
    ctx = await startTelemetryServer({
      host: '127.0.0.1',
      port: 0,
      rootDir: FIXTURES_DIR,
      storePath
    });
  });

  after(async () => {
    if (ctx) {
      ctx.hub.closeAll();
      ctx.server.closeAllConnections?.();
      await new Promise((resolve) => ctx.server.close(resolve));
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves dashboard HTML and modular CSS/JS assets with proper Content-Type headers', async () => {
    const htmlRes = await fetch(`${ctx.url}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/i);
    const html = await htmlRes.text();
    assert.ok(html.includes('Antigravity Telemetry Studio'));
    assert.ok(html.includes('/styles.css'));
    assert.ok(html.includes('/js/app.js'));

    const cssRes = await fetch(`${ctx.url}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') || '', /text\/css/i);

    const appJsRes = await fetch(`${ctx.url}/js/app.js`);
    assert.equal(appJsRes.status, 200);
    assert.match(appJsRes.headers.get('content-type') || '', /javascript/i);

    const chartsJsRes = await fetch(`${ctx.url}/js/charts.js`);
    assert.equal(chartsJsRes.status, 200);
    assert.match(chartsJsRes.headers.get('content-type') || '', /javascript/i);
  });

  it('serves GET /api/health, /api/sessions, /api/sessions/:id, and /api/analytics', async () => {
    const healthRes = await fetch(`${ctx.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health, { ok: true, sessions: 8 });

    const listRes = await fetch(`${ctx.url}/api/sessions?model=gemini-2.5-pro&sort=total_tokens&order=desc`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.sessions.length, 2);
    assert.equal(listData.sessions[0].id, 'conv-004');
    assert.equal(listData.sessions[1].id, 'conv-003');

    const detailRes = await fetch(`${ctx.url}/api/sessions/conv-001`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.session.id, 'conv-001');
    assert.ok(Array.isArray(detail.session.steps));
    assert.equal(detail.session.steps.length, 9);

    const missingRes = await fetch(`${ctx.url}/api/sessions/non-existent-id`);
    assert.equal(missingRes.status, 404);

    const analyticsRes = await fetch(`${ctx.url}/api/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json();
    assert.ok(analytics.totals);
    assert.ok(Array.isArray(analytics.by_model));
    assert.ok(Array.isArray(analytics.by_day));
    assert.ok(analytics.cache_distribution);
  });

  it('persists budgets via POST /api/budgets and dynamically evaluates them in GET /api/alerts', async () => {
    const postRes = await fetch(`${ctx.url}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        globalMaxTokens: 200_000,
        globalMaxCostUsd: 0.05,
        perModel: {
          'gemini-4-neon-high': { maxTokens: 100_000, maxCostUsd: 0.02 }
        }
      })
    });
    assert.equal(postRes.status, 200);
    const saved = await postRes.json();
    assert.equal(saved.globalMaxTokens, 200_000);

    const getBudgetsRes = await fetch(`${ctx.url}/api/budgets`);
    assert.equal(getBudgetsRes.status, 200);
    const currentBudgets = await getBudgetsRes.json();
    assert.equal(currentBudgets.globalMaxTokens, 200_000);
    assert.equal(currentBudgets.perModel['gemini-4-neon-high'].maxTokens, 100_000);

    const alertsRes = await fetch(`${ctx.url}/api/alerts`);
    assert.equal(alertsRes.status, 200);
    const { alerts } = await alertsRes.json();
    assert.ok(Array.isArray(alerts));
    assert.ok(alerts.length >= 4);
    assert.ok(alerts.every((a) => a.severity === 'critical'));
  });

  it('exports telemetry as CSV with header row and JSON', async () => {
    const csvRes = await fetch(`${ctx.url}/api/export?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/i);
    const csvText = await csvRes.text();
    const rows = csvText.trim().split('\n');
    assert.equal(rows.length, 9);
    assert.ok(rows[0].includes('total_tokens'));

    const jsonRes = await fetch(`${ctx.url}/api/export?format=json`);
    assert.equal(jsonRes.status, 200);
    assert.match(jsonRes.headers.get('content-type') || '', /application\/json/i);
    const jsonData = await jsonRes.json();
    assert.equal(jsonData.sessions.length, 8);
    assert.ok(jsonData.analytics);
  });

  it('streams initial connected SSE event and broadcasts reindex events on POST /api/reindex', async () => {
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 5000);
    try {
      const sseRes = await fetch(`${ctx.url}/api/events`, {
        signal: ac.signal,
        headers: { Accept: 'text/event-stream' }
      });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/i);

      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      async function readUntil(substring) {
        while (!buffer.includes(substring)) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
        }
        return buffer;
      }

      // Wait for initial connected event
      await readUntil('event: connected');
      assert.ok(buffer.includes('event: connected'));

      // Trigger reindex and verify broadcast arrives over SSE
      const reindexRes = await fetch(`${ctx.url}/api/reindex`, { method: 'POST' });
      assert.equal(reindexRes.status, 200);
      const reindexJson = await reindexRes.json();
      assert.equal(reindexJson.ok, true);
      assert.equal(reindexJson.indexed, 8);

      await readUntil('event: reindex');
      assert.ok(buffer.includes('event: reindex'));
      assert.ok(buffer.includes('"indexed":8'));

      ac.abort();
      await reader.cancel().catch(() => {});
    } finally {
      clearTimeout(timeout);
      ac.abort();
    }
  });
});
