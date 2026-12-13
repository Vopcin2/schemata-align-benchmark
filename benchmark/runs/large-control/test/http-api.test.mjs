import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTelemetryServer } from '../src/server.mjs';
import { TelemetryService } from '../src/service.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

async function startTestServer() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-http-'));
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

test('HTTP REST endpoints satisfy black-box contracts', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    // GET /api/health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.sessions, 8);

    // GET /api/sessions with filters & sorting
    const allRes = await fetch(`${baseUrl}/api/sessions?sort=id&order=asc`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.equal(allData.sessions.length, 8);
    assert.equal(allData.sessions[0].id, 'conv-001');

    const filteredRes = await fetch(
      `${baseUrl}/api/sessions?model=gemini-2.5-flash&minTokens=10000&search=conv-005&sort=totalTokens&order=desc`,
    );
    assert.equal(filteredRes.status, 200);
    const filtered = await filteredRes.json();
    assert.equal(filtered.sessions.length, 1);
    assert.equal(filtered.sessions[0].id, 'conv-005');

    // GET /api/sessions/:id (found & missing)
    const detailRes = await fetch(`${baseUrl}/api/sessions/conv-002`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.session.id, 'conv-002');
    assert.ok(Array.isArray(detail.session.steps));
    assert.equal(detail.session.steps.length, 14);

    const missingRes = await fetch(`${baseUrl}/api/sessions/non-existent-conv`);
    assert.equal(missingRes.status, 404);

    // GET /api/analytics
    const analyticsRes = await fetch(`${baseUrl}/api/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json();
    assert.ok(analytics.totals);
    assert.ok(Array.isArray(analytics.by_model));
    assert.ok(Array.isArray(analytics.by_day));
    assert.ok(analytics.cache_distribution);

    // GET & POST /api/budgets + dynamic GET /api/alerts
    const initialBudgets = await (await fetch(`${baseUrl}/api/budgets`)).json();
    assert.equal(initialBudgets.globalMaxTokens, null);

    const initialAlerts = await (await fetch(`${baseUrl}/api/alerts`)).json();
    assert.equal(initialAlerts.alerts.length, 0);

    const saveRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        globalMaxTokens: 10_000,
        globalMaxCostUsd: 0.01,
        perModel: { 'gemini-4-neon-high': { maxTokens: 5_000, maxCostUsd: null } },
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedBudgets = await saveRes.json();
    assert.equal(savedBudgets.globalMaxTokens, 10_000);

    const updatedAlerts = await (await fetch(`${baseUrl}/api/alerts`)).json();
    assert.equal(updatedAlerts.alerts.length, 3);

    const badBudgetRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ globalMaxTokens: -5 }),
    });
    assert.equal(badBudgetRes.status, 400);

    // POST /api/reindex
    const reindexRes = await fetch(`${baseUrl}/api/reindex`, { method: 'POST' });
    assert.equal(reindexRes.status, 200);
    const reindex = await reindexRes.json();
    assert.equal(reindex.ok, true);
    assert.equal(reindex.indexed, 8);

    // GET /api/export?format=csv & json
    const csvRes = await fetch(`${baseUrl}/api/export?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/i);
    const csvText = await csvRes.text();
    const csvLines = csvText.trim().split(/\r?\n/);
    assert.equal(csvLines.length, 9);
    assert.ok(csvLines[0].startsWith('id,model,models,'));

    const jsonRes = await fetch(`${baseUrl}/api/export?format=json`);
    assert.equal(jsonRes.status, 200);
    assert.match(jsonRes.headers.get('content-type') || '', /application\/json/i);
    const jsonExport = await jsonRes.json();
    assert.equal(jsonExport.sessions.length, 8);
    assert.ok(jsonExport.totals);

    const badExportRes = await fetch(`${baseUrl}/api/export?format=xml`);
    assert.equal(badExportRes.status, 400);
  } finally {
    await cleanup();
  }
});

test('Static UI assets return HTTP 200 with proper Content-Type headers', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    const checks = [
      ['/', /text\/html/i],
      ['/styles/main.css', /text\/css/i],
      ['/js/app.js', /javascript/i],
      ['/js/api.js', /javascript/i],
      ['/js/charts.js', /javascript/i],
      ['/js/formatters.js', /javascript/i],
    ];

    for (const [route, expectedType] of checks) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(
        res.headers.get('content-type') || '',
        expectedType,
        `Unexpected Content-Type for ${route}`,
      );
      const body = await res.text();
      assert.ok(body.length > 0, `Expected non-empty body for ${route}`);
    }

    const traversalRes = await fetch(`${baseUrl}/..%2fpackage.json`);
    assert.ok(traversalRes.status === 403 || traversalRes.status === 404);
  } finally {
    await cleanup();
  }
});
