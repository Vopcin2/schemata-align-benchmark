import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { parseTranscriptFile } from '../src/parser.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('TelemetryStore incremental mtimeMs index', () => {
  let tempDir;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-store-test-'));
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('indexes all fixture sessions and skips re-parsing unchanged files on subsequent scan', async () => {
    const storePath = path.join(tempDir, 'fixtures-index.json');
    let parseCalls = 0;

    const spyParse = async (id, filePath) => {
      parseCalls += 1;
      return parseTranscriptFile(id, filePath);
    };

    const store1 = new TelemetryStore({
      rootDir: FIXTURES_ROOT,
      storePath,
      parseFile: spyParse,
    });
    const first = await store1.scan();

    assert.equal(first.ok, true);
    assert.equal(first.indexed, 8);
    assert.equal(first.parsed, 8);
    assert.equal(first.cached, 0);
    assert.equal(parseCalls, 8);

    // Verify JSON index file persists mtimeMs per session
    const persisted = JSON.parse(await readFile(storePath, 'utf8'));
    assert.equal(typeof persisted.entries['conv-001'].mtimeMs, 'number');
    assert.equal(persisted.entries['conv-002'].session.total_tokens, 264100);

    // Fresh TelemetryStore instance reading the persisted index must skip all 8 files
    parseCalls = 0;
    const store2 = new TelemetryStore({
      rootDir: FIXTURES_ROOT,
      storePath,
      parseFile: spyParse,
    });
    const second = await store2.scan();

    assert.equal(second.ok, true);
    assert.equal(second.indexed, 8);
    assert.equal(second.parsed, 0);
    assert.equal(second.cached, 8);
    assert.equal(parseCalls, 0);
  });

  it('re-parses only modified transcripts and prunes removed sessions', async () => {
    const copiedBrain = path.join(tempDir, 'brain-copy');
    const storePath = path.join(tempDir, 'mutable-index.json');
    await cp(FIXTURES_ROOT, copiedBrain, { recursive: true });

    const store = new TelemetryStore({ rootDir: copiedBrain, storePath });
    const first = await store.scan();
    assert.equal(first.indexed, 8);
    assert.equal(first.parsed, 8);

    // Modify conv-008 (empty -> 1 turn) and bump its mtime
    const conv8Path = path.join(
      copiedBrain,
      'conv-008',
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    await writeFile(
      conv8Path,
      '{"step_index":1,"type":"PLANNER_RESPONSE","created_at":"2026-12-13T12:00:00Z","model":"gemini-2.5-flash","input_tokens":500,"cache_read_tokens":500,"output_tokens":100}\n',
      'utf8',
    );
    const future = new Date(Date.now() + 5000);
    await utimes(conv8Path, future, future);

    // Remove conv-007
    await rm(path.join(copiedBrain, 'conv-007'), { recursive: true, force: true });

    const second = await store.scan();
    assert.equal(second.indexed, 7);
    assert.equal(second.parsed, 1);
    assert.equal(second.cached, 6);
    assert.equal(second.removed, 1);

    const conv8 = store.getSessionById('conv-008');
    assert.equal(conv8.turns, 1);
    assert.equal(conv8.total_tokens, 1100);
    assert.equal(store.getSessionById('conv-007'), null);
  });
});
