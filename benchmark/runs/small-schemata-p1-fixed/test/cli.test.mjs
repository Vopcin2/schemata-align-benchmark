import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTranscriptContent } from '../src/parser.mjs';
import { aggregateMetrics } from '../src/aggregator.mjs';
import { deriveIdFromFilePath } from '../src/path-resolver.mjs';
import { formatTable } from '../src/formatter.mjs';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/cli.mjs');
const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CONV_001_DIR = path.join(FIXTURES_DIR, 'conv-001');
const CONV_001_FILE = path.join(CONV_001_DIR, '.system_generated', 'logs', 'transcript.jsonl');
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

async function runCliProcess(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('Transcript Parser CLI — Fixtures & End-to-End', () => {
  const tempDirs = [];

  after(async () => {
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('parses conv-001 directory in --format json with exact contract keys and values', async () => {
    const res = await runCliProcess([CONV_001_DIR, '--format', 'json']);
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
    assert.ok(Math.abs(parsed.cache_hit_ratio - 41700 / 58500) < 1e-12);
    assert.deepEqual(parsed.models, ['gemini-4-neon-high']);
    assert.equal(parsed.skipped_lines, 1);
    assert.equal(parsed.duration_sec, 65);
  });

  it('parses direct file path under .system_generated/logs and derives conversation id', async () => {
    const res = await runCliProcess([CONV_001_FILE, '--format=json']);
    assert.equal(res.code, 0);

    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.id, 'conv-001');
    assert.equal(parsed.total_tokens, 61020);
    assert.equal(parsed.skipped_lines, 1);
  });

  it('handles empty transcript file (conv-008) with exit 0 and zero counts', async () => {
    const res = await runCliProcess([CONV_008_DIR, '--format', 'json']);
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

  it('prints readable table output by default including total_tokens and cache_hit_ratio', async () => {
    const defaultRes = await runCliProcess([CONV_001_DIR]);
    assert.equal(defaultRes.code, 0);
    assert.equal(defaultRes.stderr, '');
    assert.match(defaultRes.stdout, /conv-001/);
    assert.match(defaultRes.stdout, /total_tokens/);
    assert.match(defaultRes.stdout, /61020/);
    assert.match(defaultRes.stdout, /cache_hit_ratio/);
    assert.match(defaultRes.stdout, /71\.3%/);

    const explicitRes = await runCliProcess([CONV_001_DIR, '--format', 'table']);
    assert.equal(explicitRes.code, 0);
    assert.equal(explicitRes.stdout, defaultRes.stdout);
  });

  it('derives id from filename stem for standalone jsonl files', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'transcript-cli-'));
    tempDirs.push(tmpDir);
    const filePath = path.join(tmpDir, 'custom-session.jsonl');
    await writeFile(
      filePath,
      [
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          model: 'model-a',
          input_tokens: 100,
          cache_read_tokens: 300,
          output_tokens: 50,
          created_at: '2026-12-10T12:00:00Z',
          tool_calls: [],
        }),
        '{not-json',
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          model: 'model-b',
          input_tokens: 200,
          cache_read_tokens: 400,
          output_tokens: 100,
          created_at: '2026-12-10T12:00:30Z',
          tool_calls: [],
        }),
      ].join('\n'),
      'utf8'
    );

    const res = await runCliProcess([filePath, '--format', 'json']);
    assert.equal(res.code, 0);

    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.id, 'custom-session');
    assert.equal(parsed.turns, 2);
    assert.equal(parsed.input_tokens, 300);
    assert.equal(parsed.cache_read_tokens, 700);
    assert.equal(parsed.output_tokens, 150);
    assert.equal(parsed.total_tokens, 1150);
    assert.equal(parsed.cache_hit_ratio, 0.7);
    assert.deepEqual(parsed.models, ['model-a', 'model-b']);
    assert.equal(parsed.skipped_lines, 1);
    assert.equal(parsed.duration_sec, 30);
  });

  it('exits non-zero with stderr message when path is missing', async () => {
    const missingPath = path.join(FIXTURES_DIR, 'conv-does-not-exist');
    const res = await runCliProcess([missingPath]);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /Error:/);
    assert.equal(res.stdout, '');
  });

  it('exits non-zero with stderr message when format is invalid or path omitted', async () => {
    const badFmt = await runCliProcess([CONV_001_DIR, '--format', 'yaml']);
    assert.notEqual(badFmt.code, 0);
    assert.match(badFmt.stderr, /Invalid format/);

    const noPath = await runCliProcess([]);
    assert.notEqual(noPath.code, 0);
    assert.match(noPath.stderr, /Usage:/);
  });
});

describe('Unit tests — Parser, Aggregator, Path Resolver, Formatter', () => {
  it('skips malformed JSON and non-object lines while ignoring blank lines', () => {
    const content = [
      '',
      '   ',
      '{broken json',
      '[1, 2, 3]',
      '42',
      'null',
      JSON.stringify({ type: 'USER_INPUT', created_at: '2026-12-10T00:00:00Z' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        model: 'm1',
        input_tokens: 10,
        cache_read_tokens: 30,
        output_tokens: 5,
        created_at: '2026-12-10T00:00:10Z',
        tool_calls: [],
      }),
      '',
    ].join('\n');

    const { records, skippedLines } = parseTranscriptContent(content);
    assert.equal(records.length, 2);
    assert.equal(skippedLines, 4);

    const summary = aggregateMetrics({ id: 'unit-test', records, skippedLines });
    assert.equal(summary.turns, 1);
    assert.equal(summary.total_tokens, 45);
    assert.equal(summary.cache_hit_ratio, 0.75);
    assert.equal(summary.skipped_lines, 4);
    assert.equal(summary.duration_sec, 10);
  });

  it('derives conversation id from nested .system_generated/logs path or filename', () => {
    assert.equal(
      deriveIdFromFilePath('F:\\brain\\conv-042\\.system_generated\\logs\\transcript.jsonl'),
      'conv-042'
    );
    assert.equal(deriveIdFromFilePath('F:\\tmp\\sample-run.jsonl'), 'sample-run');
  });

  it('formats empty summary cleanly as a table', () => {
    const table = formatTable({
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
    assert.match(table, /total_tokens/);
    assert.match(table, /cache_hit_ratio/);
    assert.match(table, /0\.0%/);
  });
});
