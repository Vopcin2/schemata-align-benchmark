import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../bin/cli.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, '..', 'bin', 'cli.mjs');
const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

function makeCaptureIo() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    getOut: () => out,
    getErr: () => err
  };
}

describe('CLI Commands (scan, summary, alerts)', () => {
  it('executes scan, summary, and alerts cleanly against fixtures', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-cli-'));
    const storePath = path.join(tmpDir, 'cli-index.json');
    try {
      const ioScan = makeCaptureIo();
      const scanRes = await runCli(['scan', '--root', FIXTURES_DIR, '--store', storePath, '--json'], ioScan);
      assert.equal(scanRes.code, 0);
      const scanPayload = JSON.parse(ioScan.getOut());
      assert.equal(scanPayload.ok, true);
      assert.equal(scanPayload.indexed, 8);

      const ioSummary = makeCaptureIo();
      const summaryRes = await runCli(['summary', '--root', FIXTURES_DIR, '--store', storePath], ioSummary);
      assert.equal(summaryRes.code, 0);
      assert.ok(ioSummary.getOut().includes('Telemetry Summary'));
      assert.ok(ioSummary.getOut().includes('gemini-4-neon-high'));

      const ioAlerts = makeCaptureIo();
      const alertsRes = await runCli(['alerts', '--root', FIXTURES_DIR, '--store', storePath, '--json'], ioAlerts);
      assert.equal(alertsRes.code, 0);
      const alertsPayload = JSON.parse(ioAlerts.getOut());
      assert.ok(Array.isArray(alertsPayload.alerts));
      assert.ok(alertsPayload.budgets);

      // Verify actual node subprocess execution on Windows
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_PATH,
        'summary',
        '--root',
        FIXTURES_DIR,
        '--store',
        storePath
      ]);
      assert.ok(stdout.includes('Telemetry Summary'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
