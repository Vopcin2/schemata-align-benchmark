import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CLI_PATH = path.resolve('F:\\schemata-align-benchmark\\benchmark\\runs\\large-schemata\\bin\\cli.mjs');

describe('CLI commands (scan, summary, alerts)', () => {
  let tmpDir;
  let storePath;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-cli-test-'));
    storePath = path.join(tmpDir, 'cli-index.json');
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs scan, summary, and alerts commands against fixtures', async () => {
    const scanOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      '--root',
      FIXTURES_DIR,
      '--store',
      storePath,
      '--json',
    ]);
    const scanJson = JSON.parse(scanOut.stdout);
    assert.equal(scanJson.ok, true);
    assert.equal(scanJson.indexed, 8);

    const summaryOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'summary',
      '--root',
      FIXTURES_DIR,
      '--store',
      storePath,
      '--json',
    ]);
    const summaryJson = JSON.parse(summaryOut.stdout);
    assert.equal(summaryJson.totals.sessions, 8);
    assert.equal(summaryJson.totals.totalTokens, 643120);

    const alertsOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'alerts',
      '--root',
      FIXTURES_DIR,
      '--store',
      storePath,
      '--json',
    ]);
    const alertsJson = JSON.parse(alertsOut.stdout);
    assert.ok(Array.isArray(alertsJson.alerts));
    // Default globalMaxTokens is 500,000 while fixture total is 643,120
    assert.ok(alertsJson.alerts.some((a) => a.id === 'global-tokens'));
  });

  it('runs compare-groups command, writes Markdown report to --out, and prints summary to stdout', async () => {
    const specPath = path.join(tmpDir, 'compare-spec.json');
    const outReportPath = path.join(tmpDir, 'reports', 'comparison.md');

    await fs.writeFile(
      specPath,
      JSON.stringify(
        {
          groups: [
            { name: 'Baseline Run', sessionIds: ['conv-001', 'conv-003'] },
            { name: 'Optimized Run', sessionIds: ['conv-002', 'conv-004'] },
            { name: 'Flash Sanity', sessionIds: ['conv-005'] },
          ],
        },
        null,
        2
      ),
      'utf8'
    );

    const compareOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'compare-groups',
      '--spec',
      specPath,
      '--root',
      FIXTURES_DIR,
      '--store',
      storePath,
      '--out',
      outReportPath,
    ]);

    assert.ok(compareOut.stdout.includes('Baseline Run'));
    assert.ok(compareOut.stdout.includes('Optimized Run'));
    assert.ok(compareOut.stdout.includes('Flash Sanity'));
    assert.ok(compareOut.stdout.includes('## Deltas (Optimized Run vs Baseline Run)'));
    assert.ok(compareOut.stdout.includes('| total_tokens |'));

    const writtenMd = await fs.readFile(outReportPath, 'utf8');
    assert.ok(writtenMd.includes('# A/B Group Comparison Report'));
    assert.ok(writtenMd.includes('Baseline Run'));
    assert.ok(writtenMd.includes('Optimized Run'));
    assert.ok(writtenMd.includes('Flash Sanity'));
    assert.ok(writtenMd.includes('| cost_usd |'));

    const jsonOut = await execFileAsync(process.execPath, [
      CLI_PATH,
      'compare-groups',
      '--spec',
      specPath,
      '--root',
      FIXTURES_DIR,
      '--store',
      storePath,
      '--json',
    ]);
    const parsed = JSON.parse(jsonOut.stdout);
    assert.equal(parsed.groups.length, 3);
    assert.ok(parsed.deltas.total_tokens);
  });
});
