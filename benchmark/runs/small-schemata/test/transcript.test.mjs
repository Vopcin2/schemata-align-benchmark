import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseCliArgs } from '../src/args.mjs';
import { DEFAULT_RATES, calculateCostUsd } from '../src/cost.mjs';
import { resolveTranscriptInput, deriveConversationId, scanBrainDirectory } from '../src/resolve.mjs';
import { parseTranscriptContent } from '../src/parser.mjs';
import { aggregateTranscript, aggregateDirectory } from '../src/metrics.mjs';
import { formatTable, formatDirectoryTable } from '../src/formatter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(PROJECT_ROOT, 'bin', 'cli.mjs');
const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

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

function invokeCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('parseCliArgs', () => {
  it('defaults format to table and supports --format json|table', () => {
    assert.deepEqual(parseCliArgs(['some/dir']), {
      inputPath: 'some/dir',
      dirPath: null,
      format: 'table',
      byModel: false,
      cost: false,
      rates: { ...DEFAULT_RATES },
    });
    assert.deepEqual(parseCliArgs(['some/dir', '--format', 'json']), {
      inputPath: 'some/dir',
      dirPath: null,
      format: 'json',
      byModel: false,
      cost: false,
      rates: { ...DEFAULT_RATES },
    });
    assert.deepEqual(parseCliArgs(['--format=table', 'some/dir']), {
      inputPath: 'some/dir',
      dirPath: null,
      format: 'table',
      byModel: false,
      cost: false,
      rates: { ...DEFAULT_RATES },
    });
  });

  it('parses v2 flags --by-model, --cost, --rate-*, and --dir', () => {
    const parsed = parseCliArgs([
      '--dir',
      'fixtures/brain',
      '--format=json',
      '--by-model',
      '--cost',
      '--rate-input',
      '3.0',
      '--rate-cache=0.5',
      '--rate-output',
      '15',
    ]);
    assert.deepEqual(parsed, {
      inputPath: null,
      dirPath: 'fixtures/brain',
      format: 'json',
      byModel: true,
      cost: true,
      rates: { input: 3.0, cache: 0.5, output: 15 },
    });
  });

  it('rejects missing path, conflicting --dir and path, invalid format, or invalid rates', () => {
    assert.throws(() => parseCliArgs([]), /Missing required <path> or --dir/);
    assert.throws(() => parseCliArgs(['some/dir', '--format', 'xml']), /Invalid format/);
    assert.throws(() => parseCliArgs(['some/dir', '--dir', 'root']), /Cannot specify both/);
    assert.throws(() => parseCliArgs(['some/dir', '--rate-input', '-1']), /Invalid value for --rate-input/);
    assert.throws(() => parseCliArgs(['some/dir', '--rate-output=abc']), /Invalid value for --rate-output/);
  });
});

describe('calculateCostUsd', () => {
  it('computes cost with default and custom per-1M-token rates', () => {
    const tokens = { input_tokens: 16800, cache_read_tokens: 41700, output_tokens: 2520 };
    const defaultCost = calculateCostUsd(tokens);
    const expectedDefault = (16800 * 2.5 + 41700 * 0.25 + 2520 * 10.0) / 1_000_000;
    assert.equal(defaultCost, expectedDefault);

    const customCost = calculateCostUsd(tokens, { input: 5, cache: 0.5, output: 20 });
    const expectedCustom = (16800 * 5 + 41700 * 0.5 + 2520 * 20) / 1_000_000;
    assert.equal(customCost, expectedCustom);
  });
});

describe('resolveTranscriptInput, deriveConversationId & scanBrainDirectory', () => {
  it('resolves conversation directory and direct transcript file to the same id', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-001');
    const directFile = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');

    const fromDir = resolveTranscriptInput(convDir);
    const fromFile = resolveTranscriptInput(directFile);

    assert.equal(fromDir.id, 'conv-001');
    assert.equal(fromFile.id, 'conv-001');
    assert.equal(fromDir.filePath, directFile);
    assert.equal(fromFile.filePath, directFile);
  });

  it('derives id from filename for standalone files', () => {
    assert.equal(deriveConversationId('C:\\tmp\\custom-run.jsonl', false), 'custom-run');
  });

  it('scans all 8 conversation directories under fixtures brain root', () => {
    const scanned = scanBrainDirectory(FIXTURES_DIR);
    assert.equal(scanned.length, 8);
    assert.deepEqual(
      scanned.map((c) => c.id),
      ['conv-001', 'conv-002', 'conv-003', 'conv-004', 'conv-005', 'conv-006', 'conv-007', 'conv-008'],
    );
  });
});

describe('parseTranscriptContent & aggregateTranscript', () => {
  it('skips malformed JSON lines and ignores blank or non-PLANNER_RESPONSE lines', () => {
    const content = [
      '',
      '{"type":"USER_INPUT","created_at":"2026-12-10T10:00:00Z","content":"hi"}',
      '{malformed line 1',
      'not valid json at all',
      '42',
      '{"type":"PLANNER_RESPONSE","model":"model-a","input_tokens":100,"cache_read_tokens":300,"output_tokens":50,"created_at":"2026-12-10T10:00:00Z","tool_calls":[]}',
      '{"type":"PLANNER_RESPONSE","model":"model-b","input_tokens":200,"cache_read_tokens":400,"output_tokens":100,"created_at":"2026-12-10T10:00:30Z","tool_calls":[{"id":"1"}]}',
      '{"type":"PLANNER_RESPONSE","model":"model-a","input_tokens":0,"cache_read_tokens":0,"output_tokens":0,"created_at":"2026-12-10T10:00:45Z","tool_calls":[]}',
      '',
    ].join('\n');

    const parsed = parseTranscriptContent(content);
    assert.equal(parsed.turns.length, 3);
    assert.equal(parsed.skipped_lines, 3);

    const summary = aggregateTranscript({ id: 'synthetic-1', ...parsed });
    assert.deepEqual(Object.keys(summary), EXPECTED_JSON_KEYS);
    assert.equal(summary.id, 'synthetic-1');
    assert.equal(summary.turns, 3);
    assert.equal(summary.input_tokens, 300);
    assert.equal(summary.cache_read_tokens, 700);
    assert.equal(summary.output_tokens, 150);
    assert.equal(summary.total_tokens, 1150);
    assert.equal(summary.cache_hit_ratio, 0.7);
    assert.deepEqual(summary.models, ['model-a', 'model-b']);
    assert.equal(summary.skipped_lines, 3);
    assert.equal(summary.duration_sec, 45);

    const withV2 = aggregateTranscript({ id: 'synthetic-1', ...parsed }, { byModel: true, cost: true });
    assert.deepEqual(withV2.by_model, {
      'model-a': {
        turns: 2,
        input_tokens: 100,
        cache_read_tokens: 300,
        output_tokens: 50,
        total_tokens: 450,
      },
      'model-b': {
        turns: 1,
        input_tokens: 200,
        cache_read_tokens: 400,
        output_tokens: 100,
        total_tokens: 700,
      },
    });
    assert.equal(withV2.cost_usd, (300 * 2.5 + 700 * 0.25 + 150 * 10.0) / 1_000_000);
  });

  it('produces zero metrics for empty content', () => {
    const parsed = parseTranscriptContent('');
    const summary = aggregateTranscript({ id: 'empty', ...parsed });
    assert.deepEqual(summary, {
      id: 'empty',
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

  it('aggregates multiple sessions descending by total_tokens', () => {
    const s1 = aggregateTranscript({
      id: 'low',
      turns: [{ model: 'm1', input_tokens: 10, cache_read_tokens: 0, output_tokens: 5, created_at: null, tool_calls: [] }],
      skipped_lines: 0,
    }, { byModel: true, cost: true });
    const s2 = aggregateTranscript({
      id: 'high',
      turns: [{ model: 'm1', input_tokens: 100, cache_read_tokens: 50, output_tokens: 20, created_at: null, tool_calls: [] }],
      skipped_lines: 1,
    }, { byModel: true, cost: true });

    const dirReport = aggregateDirectory([s1, s2], { byModel: true, cost: true });
    assert.deepEqual(dirReport.sessions.map((s) => s.id), ['high', 'low']);
    assert.equal(dirReport.totals.total_tokens, 185);
    assert.equal(dirReport.totals.by_model.m1.turns, 2);
    assert.equal(dirReport.totals.by_model.m1.total_tokens, 185);
    assert.equal(dirReport.totals.cost_usd, (110 * 2.5 + 50 * 0.25 + 25 * 10.0) / 1_000_000);

    const table = formatDirectoryTable(dirReport);
    assert.match(table, /high/);
    assert.match(table, /low/);
    assert.match(table, /TOTAL \(2\)/);
    assert.match(table, /By Model:/);
  });

  it('formats readable table output containing total_tokens and cache_hit_ratio', () => {
    const table = formatTable({
      id: 'conv-001',
      turns: 4,
      input_tokens: 16800,
      cache_read_tokens: 41700,
      output_tokens: 2520,
      total_tokens: 61020,
      cache_hit_ratio: 41700 / 58500,
      models: ['gemini-4-neon-high'],
      skipped_lines: 1,
      duration_sec: 65,
    });

    assert.match(table, /total_tokens/);
    assert.match(table, /61020/);
    assert.match(table, /cache_hit_ratio/);
    assert.match(table, /71\.28%/);
  });
});

describe('CLI black-box contract (v1 backward compatibility)', () => {
  it('parses fixture conv-001 directory with --format json', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-001');
    const result = invokeCli([convDir, '--format', 'json']);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');

    const json = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(json), EXPECTED_JSON_KEYS);
    assert.equal(json.id, 'conv-001');
    assert.equal(json.turns, 4);
    assert.equal(json.input_tokens, 16800);
    assert.equal(json.cache_read_tokens, 41700);
    assert.equal(json.output_tokens, 2520);
    assert.equal(json.total_tokens, 61020);
    assert.equal(json.cache_hit_ratio, 41700 / (16800 + 41700));
    assert.deepEqual(json.models, ['gemini-4-neon-high']);
    assert.equal(json.skipped_lines, 1);
    assert.equal(json.duration_sec, 65);
  });

  it('parses fixture conv-001 direct file path with --format json', () => {
    const filePath = path.join(FIXTURES_DIR, 'conv-001', '.system_generated', 'logs', 'transcript.jsonl');
    const result = invokeCli([filePath, '--format', 'json']);

    assert.equal(result.status, 0);
    const json = JSON.parse(result.stdout);
    assert.equal(json.id, 'conv-001');
    assert.equal(json.total_tokens, 61020);
    assert.equal(json.skipped_lines, 1);
  });

  it('extracts multiple unique models from fixture conv-006', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-006');
    const result = invokeCli([convDir, '--format', 'json']);

    assert.equal(result.status, 0);
    const json = JSON.parse(result.stdout);
    assert.equal(json.id, 'conv-006');
    assert.equal(json.turns, 2);
    assert.deepEqual(json.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
  });

  it('handles empty transcript fixture conv-008 with exit 0 and zero counts', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-008');
    const result = invokeCli([convDir, '--format', 'json']);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    const json = JSON.parse(result.stdout);
    assert.deepEqual(json, {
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

  it('prints readable table output by default and with --format table', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-001');
    const defaultRes = invokeCli([convDir]);
    const explicitRes = invokeCli([convDir, '--format', 'table']);

    assert.equal(defaultRes.status, 0);
    assert.equal(explicitRes.status, 0);
    assert.equal(defaultRes.stdout, explicitRes.stdout);
    assert.match(defaultRes.stdout, /total_tokens/);
    assert.match(defaultRes.stdout, /61020/);
    assert.match(defaultRes.stdout, /cache_hit_ratio/);
    assert.match(defaultRes.stdout, /71\.28%/);
  });

  it('exits non-zero with stderr error on missing path', () => {
    const missing = path.join(FIXTURES_DIR, 'conv-does-not-exist');
    const result = invokeCli([missing]);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Error:/);
    assert.match(result.stderr, /does not exist/i);
  });
});

describe('CLI black-box contract (v2 features)', () => {
  it('supports --by-model on mixed-model conv-006 in json and table formats', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-006');

    const jsonRes = invokeCli([convDir, '--by-model', '--format', 'json']);
    assert.equal(jsonRes.status, 0);
    assert.equal(jsonRes.stderr, '');
    const json = JSON.parse(jsonRes.stdout);

    assert.deepEqual(json.by_model, {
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
    assert.equal(Object.hasOwn(json, 'cost_usd'), false);

    const tableRes = invokeCli([convDir, '--by-model', '--format', 'table']);
    assert.equal(tableRes.status, 0);
    assert.match(tableRes.stdout, /By Model:/);
    assert.match(tableRes.stdout, /gemini-2\.5-flash/);
    assert.match(tableRes.stdout, /11430/);
    assert.match(tableRes.stdout, /gemini-4-neon-high/);
    assert.match(tableRes.stdout, /13460/);
  });

  it('supports --cost with default rates and custom rates in json and table formats', () => {
    const convDir = path.join(FIXTURES_DIR, 'conv-001');

    const defaultRes = invokeCli([convDir, '--cost', '--format', 'json']);
    assert.equal(defaultRes.status, 0);
    const defaultJson = JSON.parse(defaultRes.stdout);
    const expectedDefault = (16800 * 2.5 + 41700 * 0.25 + 2520 * 10.0) / 1_000_000;
    assert.equal(defaultJson.cost_usd, expectedDefault);
    assert.equal(Object.hasOwn(defaultJson, 'by_model'), false);

    const customRes = invokeCli([
      convDir,
      '--cost',
      '--rate-input',
      '5',
      '--rate-cache',
      '0.5',
      '--rate-output',
      '20',
      '--format',
      'json',
    ]);
    assert.equal(customRes.status, 0);
    const customJson = JSON.parse(customRes.stdout);
    const expectedCustom = (16800 * 5 + 41700 * 0.5 + 2520 * 20) / 1_000_000;
    assert.equal(customJson.cost_usd, expectedCustom);

    const tableRes = invokeCli([convDir, '--cost', '--format', 'table']);
    assert.equal(tableRes.status, 0);
    assert.match(tableRes.stdout, /cost_usd/);
    assert.match(tableRes.stdout, /\$0\.077625/);
  });

  it('supports --dir scanning all 8 fixture conversations sorted descending by total_tokens', () => {
    const jsonRes = invokeCli(['--dir', FIXTURES_DIR, '--format', 'json']);
    assert.equal(jsonRes.status, 0);
    assert.equal(jsonRes.stderr, '');
    const report = JSON.parse(jsonRes.stdout);

    assert.equal(report.sessions.length, 8);
    assert.deepEqual(
      report.sessions.map((s) => s.id),
      ['conv-002', 'conv-004', 'conv-007', 'conv-001', 'conv-003', 'conv-005', 'conv-006', 'conv-008'],
    );

    for (let i = 1; i < report.sessions.length; i += 1) {
      assert.ok(report.sessions[i - 1].total_tokens >= report.sessions[i].total_tokens);
    }

    assert.equal(report.totals.sessions, 8);
    assert.equal(report.totals.turns, 27);
    assert.equal(report.totals.input_tokens, 188300);
    assert.equal(report.totals.cache_read_tokens, 430200);
    assert.equal(report.totals.output_tokens, 24620);
    assert.equal(report.totals.total_tokens, 643120);
    assert.equal(report.totals.skipped_lines, 2);
    assert.equal(report.totals.duration_sec, 489);
    assert.equal(Object.hasOwn(report.totals, 'by_model'), false);
    assert.equal(Object.hasOwn(report.totals, 'cost_usd'), false);
  });

  it('supports --dir combined with --by-model and --cost in json and table formats', () => {
    const jsonRes = invokeCli([
      '--dir',
      FIXTURES_DIR,
      '--by-model',
      '--cost',
      '--format',
      'json',
    ]);
    assert.equal(jsonRes.status, 0);
    const report = JSON.parse(jsonRes.stdout);

    assert.equal(report.sessions.length, 8);
    for (const session of report.sessions) {
      assert.equal(typeof session.cost_usd, 'number');
      assert.equal(typeof session.by_model, 'object');
    }

    const expectedTotalCost = (188300 * 2.5 + 430200 * 0.25 + 24620 * 10.0) / 1_000_000;
    assert.equal(report.totals.cost_usd, expectedTotalCost);
    assert.deepEqual(report.totals.by_model, {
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

    const tableRes = invokeCli(['--dir', FIXTURES_DIR, '--by-model', '--cost', '--format', 'table']);
    assert.equal(tableRes.status, 0);
    assert.match(tableRes.stdout, /Session/);
    assert.match(tableRes.stdout, /conv-002/);
    assert.match(tableRes.stdout, /conv-008/);
    assert.match(tableRes.stdout, /Cost \(USD\)/);
    assert.match(tableRes.stdout, /\$0\.824500/);
    assert.match(tableRes.stdout, /TOTAL \(8\)/);
    assert.match(tableRes.stdout, /By Model:/);
    assert.match(tableRes.stdout, /gemini-4-neon-high/);
    assert.match(tableRes.stdout, /gemini-2\.5-pro/);
    assert.match(tableRes.stdout, /gemini-2\.5-flash/);
  });

  it('exits non-zero when --dir points to a missing directory', () => {
    const missing = path.join(FIXTURES_DIR, 'no-such-brain-root');
    const result = invokeCli(['--dir', missing]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Error:/);
    assert.match(result.stderr, /does not exist/i);
  });
});
