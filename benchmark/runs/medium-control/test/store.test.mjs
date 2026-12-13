import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseTranscriptFile } from '../src/parser.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

describe('TelemetryStore', () => {
  it('skips re-parsing unchanged files keyed by mtimeMs', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-store-'));
    const storePath = path.join(tempDir, 'index.json');

    try {
      let parseCalls = 0;
      const countingParser = async (id, filePath) => {
        parseCalls += 1;
        return parseTranscriptFile(id, filePath);
      };

      const store1 = new TelemetryStore({
        root: FIXTURES_ROOT,
        storePath,
        parseFile: countingParser,
      });
      const first = await store1.scan();
      assert.equal(first.ok, true);
      assert.equal(first.indexed, 8);
      assert.equal(first.parsed, 8);
      assert.equal(first.cached, 0);
      assert.equal(parseCalls, 8);

      const persisted = JSON.parse(await readFile(storePath, 'utf8'));
      assert.equal(Object.keys(persisted.sessions).length, 8);
      assert.equal(typeof persisted.sessions['conv-001'].mtimeMs, 'number');

      // New store instance loading persisted index must skip all unchanged files
      parseCalls = 0;
      const store2 = new TelemetryStore({
        root: FIXTURES_ROOT,
        storePath,
        parseFile: countingParser,
      });
      const second = await store2.scan();
      assert.equal(second.ok, true);
      assert.equal(second.indexed, 8);
      assert.equal(second.parsed, 0);
      assert.equal(second.cached, 8);
      assert.equal(parseCalls, 0);

      // Force reindex parses all files
      const forced = await store2.scan({ force: true });
      assert.equal(forced.parsed, 8);
      assert.equal(forced.cached, 0);
      assert.equal(parseCalls, 8);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('re-parses only modified transcripts and prunes removed sessions', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-mut-'));
    const brainDir = path.join(tempDir, 'brain');
    const storePath = path.join(tempDir, 'index.json');

    const writeConv = async (id, lines) => {
      const logsDir = path.join(brainDir, id, '.system_generated', 'logs');
      await mkdir(logsDir, { recursive: true });
      const filePath = path.join(logsDir, 'transcript.jsonl');
      await writeFile(filePath, lines.map((l) => JSON.stringify(l)).join('\n'), 'utf8');
      return filePath;
    };

    try {
      const fileA = await writeConv('s-a', [
        {
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-10T00:00:00Z',
          model: 'm1',
          input_tokens: 100,
          cache_read_tokens: 0,
          output_tokens: 20,
        },
      ]);
      await writeConv('s-b', [
        {
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-10T01:00:00Z',
          model: 'm1',
          input_tokens: 200,
          cache_read_tokens: 0,
          output_tokens: 30,
        },
      ]);

      const store = new TelemetryStore({ root: brainDir, storePath });
      const r1 = await store.scan();
      assert.equal(r1.indexed, 2);
      assert.equal(r1.parsed, 2);
      assert.equal(store.getSession('s-a').total_tokens, 120);

      // Update s-a and bump mtimeMs explicitly by +5s
      await writeConv('s-a', [
        {
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-10T00:00:00Z',
          model: 'm1',
          input_tokens: 500,
          cache_read_tokens: 100,
          output_tokens: 50,
        },
      ]);
      const future = new Date(Date.now() + 5000);
      await utimes(fileA, future, future);

      const r2 = await store.scan();
      assert.equal(r2.indexed, 2);
      assert.equal(r2.parsed, 1);
      assert.equal(r2.cached, 1);
      assert.equal(store.getSession('s-a').total_tokens, 650);

      // Remove s-b directory and verify pruning
      await rm(path.join(brainDir, 's-b'), { recursive: true, force: true });
      const r3 = await store.scan();
      assert.equal(r3.indexed, 1);
      assert.equal(r3.removed, 1);
      assert.equal(store.getSession('s-b'), null);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
