import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startTelemetryServer } from '../src/server.mjs';

const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

describe('HTTP REST API', () => {
  let tempDir;
  let running;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-http-'));
    running = await startTelemetryServer({
      root: FIXTURES_ROOT,
      storePath: path.join(tempDir, 'index.json'),
      port: 0,
      host: '127.0.0.1',
    });
  });

  after(async () => {
    if (running) {
      running.server.closeAllConnections();
      await running.close();
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('GET /api/health returns session count', async () => {
    const res = await fetch(`${running.url}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { ok: true, sessions: 8 });
  });

  it('GET /api/sessions supports model, minTokens, and sort queries', async () => {
    const allRes = await fetch(`${running.url}/api/sessions`);
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.sessions.length, 8);
    assert.equal('steps' in allBody.sessions[0], false);

    const filteredRes = await fetch(
      `${running.url}/api/sessions?model=gemini-2.5-flash&sort=total_tokens`,
    );
    assert.equal(filteredRes.status, 200);
    const filteredBody = await filteredRes.json();
    assert.deepEqual(
      filteredBody.sessions.map((s) => s.id),
      ['conv-005', 'conv-006'],
    );

    const minRes = await fetch(`${running.url}/api/sessions?minTokens=100000&sort=turns`);
    assert.equal(minRes.status, 200);
    const minBody = await minRes.json();
    assert.deepEqual(
      minBody.sessions.map((s) => s.id),
      ['conv-002', 'conv-004'],
    );

    const invalidSortRes = await fetch(`${running.url}/api/sessions?sort=unknown_metric`);
    assert.equal(invalidSortRes.status, 400);
  });

  it('GET /api/sessions/:id returns full session with steps or 404', async () => {
    const okRes = await fetch(`${running.url}/api/sessions/conv-001`);
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.session.id, 'conv-001');
    assert.equal(Array.isArray(okBody.session.steps), true);
    assert.equal(okBody.session.steps.length, 4);

    const missingRes = await fetch(`${running.url}/api/sessions/does-not-exist`);
    assert.equal(missingRes.status, 404);
  });

  it('GET /api/summary returns totals, by_model, and by_day', async () => {
    const res = await fetch(`${running.url}/api/summary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.totals.sessions, 8);
    assert.equal(body.totals.total_tokens, 643120);
    assert.ok(body.by_model['gemini-4-neon-high']);
    assert.ok(body.by_day['2026-12-10']);
  });

  it('POST /api/reindex runs incremental reindex and skips unchanged files', async () => {
    const res = await fetch(`${running.url}/api/reindex`, { method: 'POST' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.indexed, 8);
    assert.equal(body.parsed, 0);
    assert.equal(body.cached, 8);
  });

  it('GET /api/alerts returns default and custom threshold alerts', async () => {
    const defaultRes = await fetch(`${running.url}/api/alerts`);
    assert.equal(defaultRes.status, 200);
    const defaultBody = await defaultRes.json();
    assert.deepEqual(
      defaultBody.alerts.map((a) => a.id),
      ['conv-002'],
    );

    const customRes = await fetch(`${running.url}/api/alerts?maxTokens=100000`);
    assert.equal(customRes.status, 200);
    const customBody = await customRes.json();
    assert.deepEqual(
      customBody.alerts.map((a) => a.id),
      ['conv-002', 'conv-004'],
    );
  });

  it('returns 404 for unknown routes and 405 for unsupported methods', async () => {
    const notFound = await fetch(`${running.url}/api/unknown`);
    assert.equal(notFound.status, 404);

    const badMethod = await fetch(`${running.url}/api/health`, { method: 'POST' });
    assert.equal(badMethod.status, 405);
  });
});

describe('HTTP REST API v2', () => {
  let tempDir;
  let storePath;
  let running;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-http-v2-'));
    storePath = path.join(tempDir, 'index.json');
    running = await startTelemetryServer({
      root: FIXTURES_ROOT,
      storePath,
      port: 0,
      host: '127.0.0.1',
    });
  });

  after(async () => {
    if (running) {
      running.server.closeAllConnections();
      await running.close();
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('GET and POST /api/budgets persist next to index store and drive dynamic /api/alerts', async () => {
    const initialRes = await fetch(`${running.url}/api/budgets`);
    assert.equal(initialRes.status, 200);
    const initialBudgets = await initialRes.json();
    assert.deepEqual(initialBudgets, { perModel: {} });

    const payload = {
      globalMaxCostUsd: 0.15,
      perModel: {
        'gemini-2.5-flash': { maxTokens: 10000 },
        'gemini-2.5-pro': { maxCostUsd: 0.08 },
      },
    };

    const postRes = await fetch(`${running.url}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(postRes.status, 200);
    const savedBudgets = await postRes.json();
    assert.deepEqual(savedBudgets, payload);

    // Confirm file is persisted next to index store
    const onDisk = JSON.parse(await readFile(path.join(tempDir, 'budgets.json'), 'utf8'));
    assert.deepEqual(onDisk, payload);

    const getRes = await fetch(`${running.url}/api/budgets`);
    assert.equal(getRes.status, 200);
    assert.deepEqual(await getRes.json(), payload);

    // Alerts should include default max_tokens plus persisted cost and per-model budgets
    const alertsRes = await fetch(`${running.url}/api/alerts`);
    assert.equal(alertsRes.status, 200);
    const alertsBody = await alertsRes.json();
    assert.ok(Array.isArray(alertsBody.alerts));
    assert.ok(alertsBody.alerts.some((a) => a.rule === 'max_tokens' && a.id === 'conv-002'));
    assert.ok(
      alertsBody.alerts.some((a) => a.rule === 'global_max_cost_usd' && a.id === 'conv-002'),
    );
    assert.ok(
      alertsBody.alerts.some(
        (a) =>
          a.rule === 'model_max_tokens' &&
          a.model === 'gemini-2.5-flash' &&
          a.id === 'conv-005',
      ),
    );
    assert.ok(
      alertsBody.alerts.some(
        (a) =>
          a.rule === 'model_max_cost_usd' &&
          a.model === 'gemini-2.5-pro' &&
          a.id === 'conv-004',
      ),
    );

    // Restart server against same storePath to verify budget persistence across restarts
    running.server.closeAllConnections();
    await running.close();
    running = await startTelemetryServer({
      root: FIXTURES_ROOT,
      storePath,
      port: 0,
      host: '127.0.0.1',
    });

    const afterRestartRes = await fetch(`${running.url}/api/budgets`);
    assert.equal(afterRestartRes.status, 200);
    assert.deepEqual(await afterRestartRes.json(), payload);

    // Invalid budget payload returns 400
    const badRes = await fetch(`${running.url}/api/budgets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ globalMaxTokens: -10 }),
    });
    assert.equal(badRes.status, 400);
  });

  it('GET /api/compare returns deltas and pct_change or 404 when missing', async () => {
    const res = await fetch(`${running.url}/api/compare?a=conv-002&b=conv-001`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.a.id, 'conv-002');
    assert.equal(body.b.id, 'conv-001');
    assert.deepEqual(body.delta, {
      input_tokens: 38600,
      cache_read_tokens: 157800,
      output_tokens: 6680,
      total_tokens: 203080,
      turns: 2,
      cache_hit_ratio: 0.0699,
    });
    assert.deepEqual(body.pct_change, {
      input_tokens: 229.76,
      cache_read_tokens: 378.42,
      output_tokens: 265.08,
      total_tokens: 332.81,
      turns: 50,
    });

    const missingB = await fetch(`${running.url}/api/compare?a=conv-001&b=does-not-exist`);
    assert.equal(missingB.status, 404);

    const missingA = await fetch(`${running.url}/api/compare?a=missing&b=conv-001`);
    assert.equal(missingA.status, 404);

    const badQuery = await fetch(`${running.url}/api/compare?a=conv-001`);
    assert.equal(badQuery.status, 400);
  });

  it('GET /api/export supports csv and json with optional model and minTokens filters', async () => {
    const csvAllRes = await fetch(`${running.url}/api/export?format=csv`);
    assert.equal(csvAllRes.status, 200);
    assert.match(csvAllRes.headers.get('content-type') || '', /^text\/csv/i);
    const csvAllText = await csvAllRes.text();
    const allLines = csvAllText.split('\n');
    assert.equal(allLines.length, 9);
    assert.match(allLines[0], /^id,turns,input_tokens,/);

    const csvFilteredRes = await fetch(
      `${running.url}/api/export?format=csv&model=gemini-2.5-pro&minTokens=100000`,
    );
    assert.equal(csvFilteredRes.status, 200);
    assert.match(csvFilteredRes.headers.get('content-type') || '', /^text\/csv/i);
    const filteredLines = (await csvFilteredRes.text()).split('\n');
    assert.equal(filteredLines.length, 2);
    assert.match(filteredLines[1], /^conv-004,/);

    const jsonFilteredRes = await fetch(
      `${running.url}/api/export?format=json&model=gemini-2.5-flash`,
    );
    assert.equal(jsonFilteredRes.status, 200);
    assert.match(jsonFilteredRes.headers.get('content-type') || '', /^application\/json/i);
    const jsonBody = await jsonFilteredRes.json();
    assert.deepEqual(
      jsonBody.sessions.map((s) => s.id),
      ['conv-005', 'conv-006'],
    );

    const badFormatRes = await fetch(`${running.url}/api/export?format=xml`);
    assert.equal(badFormatRes.status, 400);
  });
});
