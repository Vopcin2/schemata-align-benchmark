import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { startServer } from '../src/server.mjs';
import { TelemetryStore } from '../src/store.mjs';

const execFileAsync = promisify(execFile);
const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CLI_PATH = path.resolve(import.meta.dirname, '..', 'bin', 'cli.mjs');

describe('HTTP REST API integration', () => {
  let tempDir;
  let store;
  let server;
  let baseUrl;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-api-test-'));
    store = new TelemetryStore({
      rootDir: FIXTURES_ROOT,
      storePath: path.join(tempDir, 'api-index.json'),
    });
    await store.scan();

    const started = await startServer({ store, port: 0, host: '127.0.0.1' });
    server = started.server;
    baseUrl = started.url;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await rm(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health returns ok and session count', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const body = await res.json();
    assert.deepEqual(body, { ok: true, sessions: 8 });
  });

  it('GET /api/sessions supports model, minTokens, and sort queries', async () => {
    const resAll = await fetch(`${baseUrl}/api/sessions?sort=total_tokens`);
    assert.equal(resAll.status, 200);
    const allBody = await resAll.json();
    assert.equal(allBody.sessions.length, 8);
    assert.equal(allBody.sessions[0].id, 'conv-002');
    assert.equal(allBody.sessions[7].id, 'conv-008');

    const resFiltered = await fetch(
      `${baseUrl}/api/sessions?model=gemini-4-neon-high&minTokens=60000&sort=duration_sec`,
    );
    assert.equal(resFiltered.status, 200);
    const filteredBody = await resFiltered.json();
    assert.deepEqual(
      filteredBody.sessions.map((s) => s.id),
      ['conv-002', 'conv-001', 'conv-007'],
    );
  });

  it('GET /api/sessions/:id returns session with steps and 404 for unknown id', async () => {
    const resOk = await fetch(`${baseUrl}/api/sessions/conv-001`);
    assert.equal(resOk.status, 200);
    const okBody = await resOk.json();
    assert.equal(okBody.session.id, 'conv-001');
    assert.equal(okBody.session.steps.length, 4);
    assert.equal(okBody.session.skipped_lines, 1);

    const resMissing = await fetch(`${baseUrl}/api/sessions/does-not-exist`);
    assert.equal(resMissing.status, 404);
    const missingBody = await resMissing.json();
    assert.ok(missingBody.error);
  });

  it('GET /api/summary returns totals, by_model, and by_day', async () => {
    const res = await fetch(`${baseUrl}/api/summary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.totals.sessions, 8);
    assert.equal(body.totals.turns, 27);
    assert.ok(body.by_model['gemini-4-neon-high']);
    assert.ok(body.by_day['2026-12-10']);
  });

  it('POST /api/reindex re-scans incrementally and returns indexed count', async () => {
    const res = await fetch(`${baseUrl}/api/reindex`, { method: 'POST' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.indexed, 8);
    assert.equal(body.cached, 8);
    assert.equal(body.parsed, 0);
  });

  it('GET /api/alerts returns sessions exceeding default and custom thresholds', async () => {
    const resDefault = await fetch(`${baseUrl}/api/alerts`);
    assert.equal(resDefault.status, 200);
    const defaultBody = await resDefault.json();
    assert.equal(defaultBody.alerts.length, 1);
    assert.equal(defaultBody.alerts[0].id, 'conv-002');

    const resCustom = await fetch(`${baseUrl}/api/alerts?maxTokens=100000`);
    assert.equal(resCustom.status, 200);
    const customBody = await resCustom.json();
    assert.deepEqual(
      customBody.alerts.map((a) => a.id),
      ['conv-002', 'conv-004'],
    );
  });
});

describe('CLI commands', () => {
  let tempDir;
  let storePath;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-cli-test-'));
    storePath = path.join(tempDir, 'cli-index.json');
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('runs scan, summary (json & table), and alerts commands', async () => {
    const scanOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
    ]);
    const scanJson = JSON.parse(scanOut.stdout);
    assert.equal(scanJson.ok, true);
    assert.equal(scanJson.indexed, 8);
    assert.equal(scanJson.parsed, 8);

    // Second scan reuses cache
    const rescanOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
    ]);
    const rescanJson = JSON.parse(rescanOut.stdout);
    assert.equal(rescanJson.cached, 8);
    assert.equal(rescanJson.parsed, 0);

    const summaryOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--format',
      'json',
    ]);
    const summaryJson = JSON.parse(summaryOut.stdout);
    assert.equal(summaryJson.totals.sessions, 8);
    assert.ok(summaryJson.by_model['gemini-2.5-pro']);
    assert.ok(summaryJson.by_day['2026-12-11']);

    const tableOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--format',
      'table',
    ]);
    assert.match(tableOut.stdout, /TOTALS/);
    assert.match(tableOut.stdout, /BY MODEL/);

    const alertsOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'alerts',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--max-tokens',
      '150000',
    ]);
    const alertsJson = JSON.parse(alertsOut.stdout);
    assert.equal(alertsJson.alerts.length, 1);
    assert.equal(alertsJson.alerts[0].id, 'conv-002');
  });

  it('runs serve command on port 0 and serves /api/health', async () => {
    const child = spawn(
      process.execPath,
      [CLI_PATH, 'serve', '--root', FIXTURES_ROOT, '--port', '0', '--store', storePath],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    try {
      const startup = await new Promise((resolve, reject) => {
        let buffer = '';
        const timer = setTimeout(() => reject(new Error('CLI serve startup timeout')), 5000);

        child.stdout.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          const newlineIdx = buffer.indexOf('\n');
          if (newlineIdx !== -1) {
            clearTimeout(timer);
            try {
              resolve(JSON.parse(buffer.slice(0, newlineIdx)));
            } catch (err) {
              reject(err);
            }
          }
        });
        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`CLI serve exited early with code ${code}`));
        });
      });

      assert.equal(startup.ok, true);
      assert.equal(startup.sessions, 8);
      assert.ok(startup.port > 0);

      const res = await fetch(`${startup.url}/api/health`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, sessions: 8 });
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
        } else {
          child.once('exit', resolve);
        }
      });
    }
  });
});
