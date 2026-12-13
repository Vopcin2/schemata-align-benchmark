import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(TEST_DIR, '..', 'bin', 'cli.mjs');
const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('CLI commands', () => {
  let tmpDir;
  let storePath;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-cli-test-'));
    storePath = path.join(tmpDir, 'cli-index.json');
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('runs scan incrementally and outputs JSON', async () => {
    const first = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath
    ]);
    const parsedFirst = JSON.parse(first.stdout);
    assert.equal(parsedFirst.ok, true);
    assert.equal(parsedFirst.indexed, 8);
    assert.equal(parsedFirst.parsed, 8);
    assert.equal(parsedFirst.cached, 0);

    const second = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath
    ]);
    const parsedSecond = JSON.parse(second.stdout);
    assert.equal(parsedSecond.ok, true);
    assert.equal(parsedSecond.indexed, 8);
    assert.equal(parsedSecond.parsed, 0);
    assert.equal(parsedSecond.cached, 8);
  });

  it('runs summary in json and table formats', async () => {
    const jsonRun = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--format',
      'json'
    ]);
    const summary = JSON.parse(jsonRun.stdout);
    assert.equal(summary.totals.sessions, 8);
    assert.equal(summary.totals.total_tokens, 643120);
    assert.ok(summary.by_model['gemini-2.5-pro']);
    assert.ok(summary.by_day['2026-12-13']);

    const tableRun = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--format',
      'table'
    ]);
    assert.match(tableRun.stdout, /TOTALS/);
    assert.match(tableRun.stdout, /BY MODEL/);
    assert.match(tableRun.stdout, /BY DAY/);
  });

  it('runs alerts with default and custom --max-tokens', async () => {
    const defaultRun = await execFileAsync(process.execPath, [
      CLI_PATH,
      'alerts',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath
    ]);
    const defaultData = JSON.parse(defaultRun.stdout);
    assert.equal(defaultData.alerts.length, 1);
    assert.equal(defaultData.alerts[0].id, 'conv-002');

    const customRun = await execFileAsync(process.execPath, [
      CLI_PATH,
      'alerts',
      '--root',
      FIXTURES_ROOT,
      '--store',
      storePath,
      '--max-tokens',
      '60000'
    ]);
    const customData = JSON.parse(customRun.stdout);
    assert.equal(customData.alerts.length, 4);
  });

  it('runs serve subcommand on ephemeral port and responds to /api/health', async () => {
    const child = spawn(
      process.execPath,
      [CLI_PATH, 'serve', '--root', FIXTURES_ROOT, '--port', '0', '--store', storePath],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    try {
      const startup = await new Promise((resolve, reject) => {
        let buf = '';
        const timer = setTimeout(() => reject(new Error('serve startup timeout')), 5000);
        child.stdout.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const nl = buf.indexOf('\n');
          if (nl !== -1) {
            clearTimeout(timer);
            resolve(JSON.parse(buf.slice(0, nl)));
          }
        });
        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`serve exited early with code ${code}`));
        });
      });

      assert.equal(startup.ok, true);
      assert.equal(startup.host, '127.0.0.1');
      assert.ok(startup.port > 0);

      const res = await fetch(`${startup.url}/api/health`);
      assert.equal(res.status, 200);
      const health = await res.json();
      assert.deepEqual(health, { ok: true, sessions: 8 });
    } finally {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  });
});
