import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  aggregateByModel,
  calculateCostUsd,
  DEFAULT_RATES,
  summarizeDirectory,
  summarizeTranscript,
} from '../src/aggregator.mjs';
import {
  formatByModelTable,
  formatDirectoryTable,
  formatJson,
  formatSummary,
  formatTable,
} from '../src/formatter.mjs';
import { parseTranscriptContent, parseTranscriptFile } from '../src/parser.mjs';
import {
  deriveConversationId,
  resolveBrainDirectory,
  resolveTranscriptTarget,
} from '../src/resolver.mjs';

const FIXTURES_DIR = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'fixtures',
  'brain',
);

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

describe('resolver', () => {
  it('resolves a conversation directory to transcript.jsonl and derives id', async () => {
    const resolved = await resolveTranscriptTarget(CONV_001_DIR);
    assert.equal(resolved.transcriptPath, CONV_001_FILE);
    assert.equal(resolved.id, 'conv-001');
  });

  it('resolves a direct transcript file inside .system_generated/logs and derives conv id', async () => {
    const resolved = await resolveTranscriptTarget(CONV_001_FILE);
    assert.equal(resolved.transcriptPath, CONV_001_FILE);
    assert.equal(resolved.id, 'conv-001');
  });

  it('derives id from filename for a standalone transcript file', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'transcript-resolver-'));
    try {
      const filePath = path.join(tmpDir, 'custom-session.jsonl');
      await writeFile(filePath, '', 'utf8');
      const resolved = await resolveTranscriptTarget(filePath);
      assert.equal(resolved.transcriptPath, filePath);
      assert.equal(resolved.id, 'custom-session');
      assert.equal(deriveConversationId(filePath), 'custom-session');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('throws when the target path does not exist', async () => {
    await assert.rejects(
      () => resolveTranscriptTarget(path.join(FIXTURES_DIR, 'conv-does-not-exist')),
      /Path not found/,
    );
  });

  it('scans all 8 conversation directories in fixtures brain root', async () => {
    const targets = await resolveBrainDirectory(FIXTURES_DIR);
    assert.equal(targets.length, 8);
    assert.deepEqual(
      targets.map((t) => t.id),
      [
        'conv-001',
        'conv-002',
        'conv-003',
        'conv-004',
        'conv-005',
        'conv-006',
        'conv-007',
        'conv-008',
      ],
    );
  });

  it('skips non-conversation files and empty subdirectories in resolveBrainDirectory', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'brain-root-'));
    try {
      await writeFile(path.join(tmpDir, 'README.txt'), 'ignore me', 'utf8');
      await mkdir(path.join(tmpDir, 'empty-subdir'));
      const logsDir = path.join(tmpDir, 'conv-valid', '.system_generated', 'logs');
      await mkdir(logsDir, { recursive: true });
      await writeFile(path.join(logsDir, 'transcript.jsonl'), '', 'utf8');

      const targets = await resolveBrainDirectory(tmpDir);
      assert.equal(targets.length, 1);
      assert.equal(targets[0].id, 'conv-valid');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('parser and aggregator', () => {
  it('parses and summarizes conv-001 accurately including malformed line skip', async () => {
    const { transcriptPath, id } = await resolveTranscriptTarget(CONV_001_DIR);
    const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);

    assert.equal(turns.length, 4);
    assert.equal(skippedLines, 1);
    assert.equal(turns[0].tool_calls.length, 1);
    assert.equal(turns[1].tool_calls.length, 2);

    const summary = summarizeTranscript({ id, turns, skippedLines });
    assert.deepEqual(Object.keys(summary), EXPECTED_JSON_KEYS);
    assert.deepEqual(summary, {
      id: 'conv-001',
      turns: 4,
      input_tokens: 16800,
      cache_read_tokens: 41700,
      output_tokens: 2520,
      total_tokens: 61020,
      cache_hit_ratio: 41700 / (16800 + 41700),
      models: ['gemini-4-neon-high'],
      skipped_lines: 1,
      duration_sec: 65,
    });
  });

  it('skips multiple malformed JSON lines without counting blank lines', () => {
    const content = [
      '',
      'not json at all',
      '{"type":"USER_INPUT","created_at":"2026-12-10T10:00:00Z"}',
      '{broken: true',
      '{"type":"PLANNER_RESPONSE","model":"m1","input_tokens":100,"cache_read_tokens":300,"output_tokens":50,"created_at":"2026-12-10T10:00:00Z","tool_calls":[]}',
      '   ',
      '{"type":"PLANNER_RESPONSE","model":"m2","input_tokens":200,"cache_read_tokens":400,"output_tokens":75,"created_at":"2026-12-10T10:00:10Z","tool_calls":[]}',
      '{"unterminated":',
      '',
    ].join('\n');

    const { turns, skippedLines } = parseTranscriptContent(content);
    assert.equal(turns.length, 2);
    assert.equal(skippedLines, 3);

    const summary = summarizeTranscript({ id: 'synthetic', turns, skippedLines });
    assert.equal(summary.turns, 2);
    assert.equal(summary.input_tokens, 300);
    assert.equal(summary.cache_read_tokens, 700);
    assert.equal(summary.output_tokens, 125);
    assert.equal(summary.total_tokens, 1125);
    assert.equal(summary.cache_hit_ratio, 0.7);
    assert.deepEqual(summary.models, ['m1', 'm2']);
    assert.equal(summary.skipped_lines, 3);
    assert.equal(summary.duration_sec, 10);
  });

  it('handles empty transcript file conv-008 with zero counts', async () => {
    const { transcriptPath, id } = await resolveTranscriptTarget(CONV_008_DIR);
    const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);
    const summary = summarizeTranscript({ id, turns, skippedLines });

    assert.deepEqual(Object.keys(summary), EXPECTED_JSON_KEYS);
    assert.deepEqual(summary, {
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

  it('collects unique models across multi-model conversation conv-006', async () => {
    const { transcriptPath, id } = await resolveTranscriptTarget(CONV_006_DIR);
    const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);
    const summary = summarizeTranscript({ id, turns, skippedLines });

    assert.equal(summary.id, 'conv-006');
    assert.equal(summary.turns, 2);
    assert.deepEqual(summary.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(summary.cache_hit_ratio, 0);
    assert.equal(summary.duration_sec, 22);
  });

  it('aggregates per-model breakdown accurately for mixed-model conv-006', async () => {
    const { transcriptPath, id } = await resolveTranscriptTarget(CONV_006_DIR);
    const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);
    const byModel = aggregateByModel(turns);

    assert.deepEqual(byModel, {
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

    const summary = summarizeTranscript({ id, turns, skippedLines }, { byModel: true });
    assert.deepEqual(summary.by_model, byModel);
  });

  it('computes cost_usd with default and custom rates', () => {
    assert.deepEqual(DEFAULT_RATES, { input: 2.5, cache: 0.25, output: 10.0 });

    const defaultCost = calculateCostUsd({
      input_tokens: 16800,
      cache_read_tokens: 41700,
      output_tokens: 2520,
    });
    assert.equal(defaultCost, (16800 * 2.5 + 41700 * 0.25 + 2520 * 10.0) / 1_000_000);

    const customCost = calculateCostUsd(
      {
        input_tokens: 100000,
        cache_read_tokens: 200000,
        output_tokens: 50000,
      },
      { input: 3.0, cache: 0.5, output: 15.0 },
    );
    assert.equal(customCost, (100000 * 3.0 + 200000 * 0.5 + 50000 * 15.0) / 1_000_000);
  });

  it('sorts directory sessions descending by total_tokens and aggregates totals', () => {
    const s1 = summarizeTranscript(
      {
        id: 'conv-a',
        turns: [
          {
            model: 'm1',
            input_tokens: 1000,
            cache_read_tokens: 0,
            output_tokens: 500,
            created_at: '2026-12-10T10:00:00Z',
            tool_calls: [],
          },
        ],
        skippedLines: 1,
      },
      { byModel: true, cost: true },
    );
    const s2 = summarizeTranscript(
      {
        id: 'conv-b',
        turns: [
          {
            model: 'm1',
            input_tokens: 4000,
            cache_read_tokens: 6000,
            output_tokens: 1000,
            created_at: '2026-12-10T10:00:00Z',
            tool_calls: [],
          },
          {
            model: 'm2',
            input_tokens: 2000,
            cache_read_tokens: 0,
            output_tokens: 500,
            created_at: '2026-12-10T10:00:20Z',
            tool_calls: [],
          },
        ],
        skippedLines: 0,
      },
      { byModel: true, cost: true },
    );

    const report = summarizeDirectory([s1, s2], { byModel: true, cost: true });
    assert.deepEqual(
      report.sessions.map((s) => s.id),
      ['conv-b', 'conv-a'],
    );
    assert.equal(report.totals.sessions, 2);
    assert.equal(report.totals.turns, 3);
    assert.equal(report.totals.input_tokens, 7000);
    assert.equal(report.totals.cache_read_tokens, 6000);
    assert.equal(report.totals.output_tokens, 2000);
    assert.equal(report.totals.total_tokens, 15000);
    assert.equal(report.totals.skipped_lines, 1);
    assert.equal(report.totals.duration_sec, 20);
    assert.deepEqual(report.totals.by_model, {
      m1: {
        turns: 2,
        input_tokens: 5000,
        cache_read_tokens: 6000,
        output_tokens: 1500,
        total_tokens: 12500,
      },
      m2: {
        turns: 1,
        input_tokens: 2000,
        cache_read_tokens: 0,
        output_tokens: 500,
        total_tokens: 2500,
      },
    });
    assert.equal(
      report.totals.cost_usd,
      (7000 * 2.5 + 6000 * 0.25 + 2000 * 10.0) / 1_000_000,
    );
  });
});

describe('formatter', () => {
  it('formats readable table output containing total_tokens and cache_hit_ratio', () => {
    const summary = {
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
    };

    const table = formatTable(summary);
    assert.match(table, /total_tokens/);
    assert.match(table, /61020/);
    assert.match(table, /cache_hit_ratio/);
    assert.match(table, /71\.3%/);
    assert.match(table, /gemini-4-neon-high/);
  });

  it('formats valid JSON with exact summary keys', () => {
    const summary = {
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
    };

    const json = formatJson(summary);
    const parsed = JSON.parse(json);
    assert.deepEqual(Object.keys(parsed), EXPECTED_JSON_KEYS);
    assert.deepEqual(parsed, summary);
    assert.equal(formatSummary(summary, 'json'), json);
  });

  it('formats cost_usd and per-model breakdown in table mode', () => {
    const summary = {
      id: 'conv-006',
      turns: 2,
      input_tokens: 23500,
      cache_read_tokens: 0,
      output_tokens: 1390,
      total_tokens: 24890,
      cache_hit_ratio: 0,
      models: ['gemini-2.5-flash', 'gemini-4-neon-high'],
      skipped_lines: 0,
      duration_sec: 22,
      by_model: {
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
      },
      cost_usd: 0.07265,
    };

    const table = formatTable(summary);
    assert.match(table, /cost_usd/);
    assert.match(table, /\$0\.072650/);
    assert.match(table, /By Model:/);
    assert.match(table, /gemini-2\.5-flash/);
    assert.match(table, /11430/);
    assert.match(table, /gemini-4-neon-high/);
    assert.match(table, /13460/);
    assert.equal(formatByModelTable({}), 'By Model:\n(none)');
  });

  it('formats multi-session directory summary table via formatDirectoryTable', () => {
    const report = {
      sessions: [
        {
          id: 'conv-002',
          turns: 6,
          input_tokens: 55400,
          cache_read_tokens: 199500,
          output_tokens: 9200,
          total_tokens: 264100,
          cache_hit_ratio: 199500 / 254900,
          duration_sec: 158,
          cost_usd: 0.280375,
        },
      ],
      totals: {
        sessions: 1,
        turns: 6,
        input_tokens: 55400,
        cache_read_tokens: 199500,
        output_tokens: 9200,
        total_tokens: 264100,
        cache_hit_ratio: 199500 / 254900,
        duration_sec: 158,
        cost_usd: 0.280375,
      },
    };

    const table = formatDirectoryTable(report);
    assert.match(table, /Session/);
    assert.match(table, /conv-002/);
    assert.match(table, /264100/);
    assert.match(table, /Cost \(USD\)/);
    assert.match(table, /\$0\.280375/);
    assert.match(table, /TOTAL \(1\)/);
    assert.equal(formatSummary(report, 'table'), table);
  });
});
