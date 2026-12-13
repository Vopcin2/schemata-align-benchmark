import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startTelemetryServer } from '../src/server.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('HTTP REST API integration', () => {
  let tmpDir;
  let instance;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-http-test-'));
    instance = await startTelemetryServer({
      root: FIXTURES_ROOT,
      port: 0,
      host: '127.0.0.1',
      storePath: path.join(tmpDir, 'index.json')
    });
  });

  after(async () => {
    if (instance?.server) {
      instance.server.closeAllConnections?.();
      await new Promise((resolve) => instance.server.close(resolve));
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health returns 200 with session count', async () => {
    const res = await fetch(`${instance.url}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const data = await res.json();
    assert.deepEqual(data, { ok: true, sessions: 8 });
  });

  it('GET /api/sessions supports model, minTokens, and sort query parameters', async () => {
    const allRes = await fetch(`${instance.url}/api/sessions`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.equal(allData.sessions.length, 8);
    assert.equal(allData.sessions[0].steps, undefined);

    const filteredRes = await fetch(
      `${instance.url}/api/sessions?model=gemini-4-neon-high&minTokens=60000&sort=output_tokens`
    );
    assert.equal(filteredRes.status, 200);
    const filtered = await filteredRes.json();
    assert.deepEqual(
      filtered.sessions.map((s) => s.id),
      ['conv-002', 'conv-001', 'conv-007']
    );

    const badSortRes = await fetch(`${instance.url}/api/sessions?sort=bad_field`);
    assert.equal(badSortRes.status, 400);
  });

  it('GET /api/sessions/:id returns full session with steps and 404 when missing', async () => {
    const res = await fetch(`${instance.url}/api/sessions/conv-001`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.session.id, 'conv-001');
    assert.equal(data.session.turns, 4);
    assert.equal(Array.isArray(data.session.steps), true);
    assert.equal(data.session.steps.length, 4);

    const missingRes = await fetch(`${instance.url}/api/sessions/nonexistent-id`);
    assert.equal(missingRes.status, 404);
  });

  it('GET /api/summary returns totals, by_model, and by_day', async () => {
    const res = await fetch(`${instance.url}/api/summary`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.totals.sessions, 8);
    assert.equal(data.totals.total_tokens, 643120);
    assert.ok(data.by_model['gemini-4-neon-high']);
    assert.ok(data.by_day['2026-12-10']);
  });

  it('POST /api/reindex incrementally reindexes and returns counts', async () => {
    const wrongMethod = await fetch(`${instance.url}/api/reindex`);
    assert.equal(wrongMethod.status, 405);

    const res = await fetch(`${instance.url}/api/reindex`, { method: 'POST' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.indexed, 8);
    assert.equal(data.parsed, 0);
    assert.equal(data.cached, 8);
  });

  it('GET /api/alerts returns threshold alerts', async () => {
    const res = await fetch(`${instance.url}/api/alerts`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.alerts.length, 1);
    assert.equal(data.alerts[0].id, 'conv-002');

    const customRes = await fetch(`${instance.url}/api/alerts?maxTokens=60000`);
    assert.equal(customRes.status, 200);
    const customData = await customRes.json();
    assert.equal(customData.alerts.length, 4);
  });
});
