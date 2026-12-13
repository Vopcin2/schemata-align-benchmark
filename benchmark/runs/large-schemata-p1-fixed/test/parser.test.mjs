import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverTranscriptFiles, parseTranscriptFile, parseTranscriptContent } from '../src/parser.mjs';
import { TelemetryStore } from '../src/store.mjs';
import { DEFAULT_BRAIN_ROOT, resolveDefaultRoot, parseCliArgs } from '../src/config.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('Config & Defaults', () => {
  it('resolves default root from ANTIGRAVITY_BRAIN_DIR or Windows fallback', () => {
    assert.equal(resolveDefaultRoot({}), DEFAULT_BRAIN_ROOT);
    assert.equal(
      resolveDefaultRoot({ ANTIGRAVITY_BRAIN_DIR: 'D:\\custom\\brain' }),
      'D:\\custom\\brain'
    );
  });

  it('parses CLI flags and defaults cleanly', () => {
    const opts = parseCliArgs(['serve', '--port', '4123', '--root', FIXTURES_DIR], {});
    assert.equal(opts.command, 'serve');
    assert.equal(opts.port, 4123);
    assert.equal(opts.root, path.resolve(FIXTURES_DIR));
  });
});

describe('Transcript Parser & Incremental Store', () => {
  it('discovers all 8 fixture sessions', async () => {
    const files = await discoverTranscriptFiles(FIXTURES_DIR);
    assert.equal(files.length, 8);
    assert.deepEqual(
      files.map((f) => f.sessionId),
      ['conv-001', 'conv-002', 'conv-003', 'conv-004', 'conv-005', 'conv-006', 'conv-007', 'conv-008']
    );
  });

  it('skips corrupted JSONL lines gracefully and computes accurate token totals (conv-001)', async () => {
    const files = await discoverTranscriptFiles(FIXTURES_DIR);
    const conv1 = await parseTranscriptFile(files.find((f) => f.sessionId === 'conv-001'));
    assert.equal(conv1.id, 'conv-001');
    assert.equal(conv1.corrupted_lines, 1);
    assert.equal(conv1.turn_count, 4);
    assert.equal(conv1.input_tokens, 16800);
    assert.equal(conv1.cache_read_tokens, 41700);
    assert.equal(conv1.output_tokens, 2520);
    assert.equal(conv1.total_tokens, 61020);
    assert.equal(conv1.model, 'gemini-4-neon-high');
    assert.ok(conv1.cache_hit_rate > 0.71 && conv1.cache_hit_rate < 0.72);
    assert.ok(conv1.steps.length === 9);
  });

  it('tracks multi-model sessions (conv-006), truncated steps (conv-007), and empty files (conv-008)', async () => {
    const files = await discoverTranscriptFiles(FIXTURES_DIR);
    const conv6 = await parseTranscriptFile(files.find((f) => f.sessionId === 'conv-006'));
    assert.deepEqual(conv6.models.sort(), ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(conv6.model, 'gemini-4-neon-high');
    assert.ok(conv6.model_breakdown['gemini-2.5-flash']);
    assert.ok(conv6.model_breakdown['gemini-4-neon-high']);

    const conv7 = await parseTranscriptFile(files.find((f) => f.sessionId === 'conv-007'));
    assert.equal(conv7.truncated_steps, 3);

    const conv8 = await parseTranscriptFile(files.find((f) => f.sessionId === 'conv-008'));
    assert.equal(conv8.step_count, 0);
    assert.equal(conv8.total_tokens, 0);
    assert.equal(conv8.model, 'unknown');
  });

  it('handles arbitrary malformed input without throwing', () => {
    const parsed = parseTranscriptContent('not-json\n[]\n{"step_index":0,"model":"gpt-4o","input_tokens":100,"output_tokens":50}\n', {
      sessionId: 'synthetic'
    });
    assert.equal(parsed.corrupted_lines, 2);
    assert.equal(parsed.step_count, 1);
    assert.equal(parsed.total_tokens, 150);
  });

  it('persists mtime-keyed index and skips unchanged files on subsequent reindex', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-telemetry-store-'));
    const storePath = path.join(tmpDir, 'index.json');
    try {
      const store1 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });
      const first = await store1.reindex();
      assert.equal(first.indexed, 8);
      assert.equal(first.parsed, 8);
      assert.equal(first.cached, 0);

      // Reload fresh instance from same store file -> all 8 should be cache hits
      const store2 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });
      const second = await store2.reindex();
      assert.equal(second.indexed, 8);
      assert.equal(second.parsed, 0);
      assert.equal(second.cached, 8);
      assert.equal(store2.getSessions().length, 8);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
