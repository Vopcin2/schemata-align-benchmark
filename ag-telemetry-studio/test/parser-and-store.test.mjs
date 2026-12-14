import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DEFAULT_BRAIN_DIR, resolveRootDir } from '../src/config/defaults.mjs';
import { discoverTranscripts, parseTranscriptFile } from '../src/core/parser.mjs';
import { TelemetryStore } from '../src/core/store.mjs';

const FIXTURES_DIR = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('Config defaults, JSONL parser, and incremental mtime store', () => {
  let tmpDir;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-store-test-'));
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves root dir from CLI -> env -> default Windows path', () => {
    const prevEnv = process.env.ANTIGRAVITY_BRAIN_DIR;
    try {
      delete process.env.ANTIGRAVITY_BRAIN_DIR;
      assert.equal(resolveRootDir(), DEFAULT_BRAIN_DIR);

      process.env.ANTIGRAVITY_BRAIN_DIR = 'F:\\custom\\brain';
      assert.equal(resolveRootDir(), path.resolve('F:\\custom\\brain'));
      assert.equal(resolveRootDir('F:\\cli\\override'), path.resolve('F:\\cli\\override'));
    } finally {
      if (prevEnv === undefined) {
        delete process.env.ANTIGRAVITY_BRAIN_DIR;
      } else {
        process.env.ANTIGRAVITY_BRAIN_DIR = prevEnv;
      }
    }
  });

  it('discovers all 8 fixture sessions and handles corrupted, truncated, multi-model, and empty transcripts', async () => {
    const discovered = await discoverTranscripts(FIXTURES_DIR);
    assert.equal(discovered.length, 8);
    assert.deepEqual(
      discovered.map((d) => d.sessionId),
      ['conv-001', 'conv-002', 'conv-003', 'conv-004', 'conv-005', 'conv-006', 'conv-007', 'conv-008']
    );

    const byId = new Map();
    for (const item of discovered) {
      byId.set(item.sessionId, await parseTranscriptFile(item.transcriptPath, item.sessionId, item));
    }

    // conv-001: 1 corrupted line, 9 valid steps, 4 planner turns
    const c1 = byId.get('conv-001');
    assert.equal(c1.corruptedLines, 1);
    assert.equal(c1.stepCount, 9);
    assert.equal(c1.turnCount, 4);
    assert.equal(c1.inputTokens, 16800);
    assert.equal(c1.cacheReadTokens, 41700);
    assert.equal(c1.outputTokens, 2520);
    assert.equal(c1.totalTokens, 61020);
    assert.equal(c1.model, 'gemini-4-neon-high');

    // conv-003: 1 corrupted line
    const c3 = byId.get('conv-003');
    assert.equal(c3.corruptedLines, 1);
    assert.equal(c3.model, 'gemini-2.5-pro');

    // conv-006: multi-model session
    const c6 = byId.get('conv-006');
    assert.deepEqual(c6.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(c6.totalTokens, 24890);

    // conv-007: truncated fields tracked
    const c7 = byId.get('conv-007');
    assert.equal(c7.truncatedCount, 3);

    // conv-008: 0-byte empty file handled cleanly
    const c8 = byId.get('conv-008');
    assert.equal(c8.stepCount, 0);
    assert.equal(c8.totalTokens, 0);
    assert.equal(c8.corruptedLines, 0);
    assert.equal(c8.model, 'unknown');
  });

  it('indexes incrementally by mtime and persists index JSON to --store', async () => {
    const storePath = path.join(tmpDir, 'index.json');
    const store1 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });

    const first = await store1.sync();
    assert.equal(first.indexed, 8);
    assert.equal(first.parsed, 8);
    assert.equal(first.cached, 0);

    const rawSaved = JSON.parse(await fs.readFile(storePath, 'utf8'));
    assert.equal(rawSaved.sessions.length, 8);
    const statBeforeWarm = await fs.stat(storePath);

    // Reload into a fresh TelemetryStore instance and sync again: all 8 should be cache hits
    // and the unchanged index file on disk must not be rewritten unnecessarily
    const store2 = new TelemetryStore({ rootDir: FIXTURES_DIR, storePath });
    const second = await store2.sync();
    assert.equal(second.indexed, 8);
    assert.equal(second.parsed, 0);
    assert.equal(second.cached, 8);
    assert.equal(second.removed, 0);
    const statAfterWarm = await fs.stat(storePath);
    assert.equal(statAfterWarm.mtimeMs, statBeforeWarm.mtimeMs);
  });
});
