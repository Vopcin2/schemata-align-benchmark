import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const CLI_PATH = path.join(PROJECT_ROOT, 'bin', 'cli.mjs');
const FIXTURES_DIR = path.resolve(PROJECT_ROOT, '..', '..', 'fixtures', 'brain');

const CONV_001_DIR = path.join(FIXTURES_DIR, 'conv-001');
const CONV_001_FILE = path.join(
  CONV_001_DIR,
  '.system_generated',
  'logs',
  'transcript.jsonl',
);
const CONV_006_DIR = path.join(FIXTURES_DIR, 'conv-006');
const CONV_008_DIR = path.join(FIXTURES_DIR, 'conv-008');

const EXPECTED_JSON_KEYS = [
  'id',
  'turns',
  'input_tokens',
  'cache_read_tokens',
  'output_tokens',
  'total_tokens',
  'cache_hit_ratio',
  'models',
  'skipped_lines',
  'duration_sec',
];

/**
 * Run bin/cli.mjs as a subprocess and return exit code, stdout, and stderr.
 *
 * @param {string[]} args
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
async function invokeCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [CLI_PATH, ...args],
      { cwd: PROJECT_ROOT },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('CLI black-box contract (bin/cli.mjs)', () => {
  it('outputs exact JSON schema for conv-001 directory with --format json', async () => {
    const res = await invokeCli([CONV_001_DIR, '--format', 'json']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    assert.deepEqual(Object.keys(parsed), EXPECTED_JSON_KEYS);
    assert.equal(parsed.id, 'conv-001');
    assert.equal(parsed.turns, 4);
    assert.equal(parsed.input_tokens, 16800);
    assert.equal(parsed.cache_read_tokens, 41700);
    assert.equal(parsed.output_tokens, 2520);
    assert.equal(parsed.total_tokens, 61020);
    assert.equal(parsed.cache_hit_ratio, 41700 / 58500);
    assert.deepEqual(parsed.models, ['gemini-4-neon-high']);
    assert.equal(parsed.skipped_lines, 1);
    assert.equal(parsed.duration_sec, 65);
  });

  it('accepts direct transcript file path and derives conversation id', async () => {
    const res = await invokeCli([CONV_001_FILE, '--format=json']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.id, 'conv-001');
    assert.equal(parsed.turns, 4);
    assert.equal(parsed.skipped_lines, 1);
  });

  it('defaults to readable table output containing total_tokens and cache_hit_ratio', async () => {
    const res = await invokeCli([CONV_001_DIR]);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /total_tokens/);
    assert.match(res.stdout, /61020/);
    assert.match(res.stdout, /cache_hit_ratio/);
    assert.match(res.stdout, /71\.3%/);
  });

  it('supports explicit --format table', async () => {
    const res = await invokeCli([CONV_001_DIR, '--format', 'table']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /conv-001/);
    assert.match(res.stdout, /total_tokens/);
    assert.match(res.stdout, /cache_hit_ratio/);
  });

  it('exits 0 with zero counts for empty transcript conv-008', async () => {
    const res = await invokeCli([CONV_008_DIR, '--format', 'json']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    assert.deepEqual(Object.keys(parsed), EXPECTED_JSON_KEYS);
    assert.deepEqual(parsed, {
      id: 'conv-008',
      turns: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      cache_hit_ratio: 0,
      models: [],
      skipped_lines: 0,
      duration_sec: 0,
    });
  });

  it('exits non-zero with stderr error for missing path', async () => {
    const missing = path.join(FIXTURES_DIR, 'non-existent-conv-999');
    const res = await invokeCli([missing]);
    assert.notEqual(res.code, 0);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /Error:/);
    assert.match(res.stderr, /Path not found/);
  });

  it('exits non-zero with stderr error when directory has no transcript.jsonl', async () => {
    const emptyDir = await mkdtemp(path.join(os.tmpdir(), 'empty-conv-dir-'));
    try {
      const res = await invokeCli([emptyDir]);
      assert.notEqual(res.code, 0);
      assert.equal(res.stdout, '');
      assert.match(res.stderr, /Transcript file not found/);
    } finally {
      await rm(emptyDir, { recursive: true, force: true });
    }
  });

  it('exits non-zero with stderr error for invalid --format value', async () => {
    const res = await invokeCli([CONV_001_DIR, '--format', 'xml']);
    assert.notEqual(res.code, 0);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /Invalid format/);
  });

  it('outputs by_model breakdown in JSON for mixed-model conv-006', async () => {
    const res = await invokeCli([CONV_006_DIR, '--format', 'json', '--by-model']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.id, 'conv-006');
    assert.equal(parsed.turns, 2);
    assert.equal(parsed.total_tokens, 24890);
    assert.equal('cost_usd' in parsed, false);
    assert.deepEqual(parsed.by_model, {
      'gemini-2.5-flash': {
        turns: 1,
        input_tokens: 11000,
        cache_read_tokens: 0,
        output_tokens: 430,
        total_tokens: 11430,
      },
      'gemini-4-neon-high': {
        turns: 1,
        input_tokens: 12500,
        cache_read_tokens: 0,
        output_tokens: 960,
        total_tokens: 13460,
      },
    });
  });

  it('prints per-model breakdown section in table output with --by-model', async () => {
    const res = await invokeCli([CONV_006_DIR, '--format', 'table', '--by-model']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /By Model:/);
    assert.match(res.stdout, /gemini-2\.5-flash/);
    assert.match(res.stdout, /11430/);
    assert.match(res.stdout, /gemini-4-neon-high/);
    assert.match(res.stdout, /13460/);
  });

  it('computes cost_usd with default rates in JSON and table when --cost is passed', async () => {
    const expectedCost = (16800 * 2.5 + 41700 * 0.25 + 2520 * 10.0) / 1_000_000;

    const jsonRes = await invokeCli([CONV_001_DIR, '--format', 'json', '--cost']);
    assert.equal(jsonRes.code, 0);
    assert.equal(jsonRes.stderr, '');
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.cost_usd, expectedCost);
    assert.equal('by_model' in parsed, false);

    const tableRes = await invokeCli([CONV_001_DIR, '--format', 'table', '--cost']);
    assert.equal(tableRes.code, 0);
    assert.equal(tableRes.stderr, '');
    assert.match(tableRes.stdout, /cost_usd/);
    assert.match(tableRes.stdout, /\$0\.077625/);
  });

  it('computes cost_usd with custom --rate-input, --rate-cache, and --rate-output', async () => {
    const res = await invokeCli([
      CONV_001_DIR,
      '--format',
      'json',
      '--cost',
      '--rate-input',
      '4.0',
      '--rate-cache=0.5',
      '--rate-output',
      '12.0',
    ]);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    const expected = (16800 * 4.0 + 41700 * 0.5 + 2520 * 12.0) / 1_000_000;
    assert.equal(parsed.cost_usd, expected);
  });

  it('scans all 8 fixture conversations with --dir sorted descending by total_tokens', async () => {
    const res = await invokeCli(['--dir', FIXTURES_DIR, '--format', 'json']);
    assert.equal(res.code, 0);
    assert.equal(res.stderr, '');

    const parsed = JSON.parse(res.stdout);
    assert.equal(Array.isArray(parsed.sessions), true);
    assert.equal(parsed.sessions.length, 8);
    assert.deepEqual(
      parsed.sessions.map((s) => s.id),
      [
        'conv-002',
        'conv-004',
        'conv-007',
        'conv-001',
        'conv-003',
        'conv-005',
        'conv-006',
        'conv-008',
      ],
    );

    for (let i = 1; i < parsed.sessions.length; i += 1) {
      assert.ok(
        parsed.sessions[i - 1].total_tokens >= parsed.sessions[i].total_tokens,
        `expected sessions sorted descending at index ${i}`,
      );
    }

    assert.equal(parsed.totals.sessions, 8);
    assert.equal(parsed.totals.turns, 27);
    assert.equal(parsed.totals.input_tokens, 188300);
    assert.equal(parsed.totals.cache_read_tokens, 430200);
    assert.equal(parsed.totals.output_tokens, 24620);
    assert.equal(parsed.totals.total_tokens, 643120);
    assert.equal(parsed.totals.skipped_lines, 2);
    assert.equal('by_model' in parsed.totals, false);
    assert.equal('cost_usd' in parsed.totals, false);
  });

  it('applies --by-model and --cost in --dir JSON and table outputs', async () => {
    const jsonRes = await invokeCli([
      `--dir=${FIXTURES_DIR}`,
      '--format=json',
      '--by-model',
      '--cost',
    ]);
    assert.equal(jsonRes.code, 0);
    assert.equal(jsonRes.stderr, '');

    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.sessions.length, 8);
    const conv006 = parsed.sessions.find((s) => s.id === 'conv-006');
    assert.ok(conv006);
    assert.deepEqual(Object.keys(conv006.by_model), [
      'gemini-2.5-flash',
      'gemini-4-neon-high',
    ]);
    assert.equal(
      parsed.totals.cost_usd,
      (188300 * 2.5 + 430200 * 0.25 + 24620 * 10.0) / 1_000_000,
    );
    assert.deepEqual(parsed.totals.by_model, {
      'gemini-4-neon-high': {
        turns: 14,
        input_tokens: 107400,
        cache_read_tokens: 278600,
        output_tokens: 15130,
        total_tokens: 401130,
      },
      'gemini-2.5-pro': {
        turns: 8,
        input_tokens: 56800,
        cache_read_tokens: 118700,
        output_tokens: 7110,
        total_tokens: 182610,
      },
      'gemini-2.5-flash': {
        turns: 5,
        input_tokens: 24100,
        cache_read_tokens: 32900,
        output_tokens: 2380,
        total_tokens: 59380,
      },
    });

    const tableRes = await invokeCli([
      '--dir',
      FIXTURES_DIR,
      '--format',
      'table',
      '--by-model',
      '--cost',
    ]);
    assert.equal(tableRes.code, 0);
    assert.equal(tableRes.stderr, '');
    assert.match(tableRes.stdout, /conv-002/);
    assert.match(tableRes.stdout, /conv-008/);
    assert.match(tableRes.stdout, /TOTAL \(8\)/);
    assert.match(tableRes.stdout, /\$0\.824500/);
    assert.match(tableRes.stdout, /By Model:/);
    assert.match(tableRes.stdout, /gemini-2\.5-pro/);
  });

  it('exits non-zero for invalid rate or conflicting --dir and path', async () => {
    const badRate = await invokeCli([CONV_001_DIR, '--cost', '--rate-input', '-5']);
    assert.notEqual(badRate.code, 0);
    assert.equal(badRate.stdout, '');
    assert.match(badRate.stderr, /Invalid value "-5" for --rate-input/);

    const conflict = await invokeCli([CONV_001_DIR, '--dir', FIXTURES_DIR]);
    assert.notEqual(conflict.code, 0);
    assert.equal(conflict.stdout, '');
    assert.match(conflict.stderr, /Cannot specify both --dir/);

    const notDir = await invokeCli(['--dir', CONV_001_FILE]);
    assert.notEqual(notDir.code, 0);
    assert.equal(notDir.stdout, '');
    assert.match(notDir.stderr, /Path is not a directory/);
  });
});
