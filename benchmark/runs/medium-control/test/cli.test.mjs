import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(import.meta.dirname, '..', 'bin', 'cli.mjs');
const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

async function runCli(args) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
  });
  return { stdout, stderr };
}

describe('CLI commands', () => {
  let tempDir;
  let storePath;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-cli-'));
    storePath = path.join(tempDir, 'cli-index.json');
  });

  after(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('scan builds incremental index and caches on second run', async () => {
    const first = await runCli(['scan', '--root', FIXTURES_ROOT, '--store', storePath]);
    const firstJson = JSON.parse(first.stdout);
    assert.equal(firstJson.ok, true);
    assert.equal(firstJson.indexed, 8);
    assert.equal(firstJson.parsed, 8);
    assert.equal(firstJson.cached, 0);

    const second = await runCli(['scan', '--root', FIXTURES_ROOT, '--store', storePath]);
    const secondJson = JSON.parse(second.stdout);
    assert.equal(secondJson.ok, true);
    assert.equal(secondJson.indexed, 8);
    assert.equal(secondJson.parsed, 0);
    assert.equal(secondJson.cached, 8);
  });

  it('summary outputs JSON and table formats', async () => {
    const jsonRes = await runCli(['summary', '--root', FIXTURES_ROOT, '--store', storePath]);
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.totals.sessions, 8);
    assert.equal(parsed.totals.total_tokens, 643120);
    assert.ok(parsed.by_model['gemini-2.5-pro']);
    assert.ok(parsed.by_day['2026-12-13']);

    const tableRes = await runCli([
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--format',
      'table',
    ]);
    assert.match(tableRes.stdout, /TOTALS/);
    assert.match(tableRes.stdout, /BY MODEL/);
    assert.match(tableRes.stdout, /BY DAY/);
  });

  it('alerts filters sessions exceeding max-tokens', async () => {
    const defaultRes = await runCli(['alerts', '--root', FIXTURES_ROOT, '--store', storePath]);
    const defaultJson = JSON.parse(defaultRes.stdout);
    assert.deepEqual(
      defaultJson.alerts.map((a) => a.id),
      ['conv-002'],
    );

    const customRes = await runCli([
      'alerts',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--max-tokens',
      '100000',
    ]);
    const customJson = JSON.parse(customRes.stdout);
    assert.deepEqual(
      customJson.alerts.map((a) => a.id),
      ['conv-002', 'conv-004'],
    );
  });

  it('compare outputs JSON delta and pct_change for two sessions and fails if missing', async () => {
    const res = await runCli([
      'compare',
      'conv-002',
      'conv-001',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
    ]);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.a.id, 'conv-002');
    assert.equal(parsed.b.id, 'conv-001');
    assert.deepEqual(parsed.delta, {
      input_tokens: 38600,
      cache_read_tokens: 157800,
      output_tokens: 6680,
      total_tokens: 203080,
      turns: 2,
      cache_hit_ratio: 0.0699,
    });
    assert.deepEqual(parsed.pct_change, {
      input_tokens: 229.76,
      cache_read_tokens: 378.42,
      output_tokens: 265.08,
      total_tokens: 332.81,
      turns: 50,
    });

    await assert.rejects(
      () =>
        runCli([
          'compare',
          'conv-001',
          'missing-session',
          '--root',
          FIXTURES_ROOT,
          '--store',
          storePath,
        ]),
      (err) => err && err.code === 1,
    );
  });

  it('serve starts HTTP server on port 0 and answers /api/health', async () => {
    const child = spawn(
      process.execPath,
      [CLI_PATH, 'serve', '--root', FIXTURES_ROOT, '--port', '0', '--store', storePath],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    try {
      const startupLine = await new Promise((resolve, reject) => {
        let buffer = '';
        const timeout = setTimeout(() => {
          reject(new Error('Timed out waiting for serve CLI startup output'));
        }, 5000);

        child.stdout.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          const nlIndex = buffer.indexOf('\n');
          if (nlIndex !== -1) {
            clearTimeout(timeout);
            resolve(buffer.slice(0, nlIndex).trim());
          }
        });

        child.once('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });

        child.once('exit', (code) => {
          clearTimeout(timeout);
          reject(new Error(`serve CLI exited early with code ${code}`));
        });
      });

      const info = JSON.parse(startupLine);
      assert.equal(info.ok, true);
      assert.equal(info.sessions, 8);
      assert.ok(info.port > 0);

      const res = await fetch(`${info.url}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { ok: true, sessions: 8 });
    } finally {
      child.kill();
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
