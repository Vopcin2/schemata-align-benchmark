import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { parseTranscriptFile } from '../src/parser.mjs';
import { TelemetryStore } from '../src/store.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('TelemetryStore incremental mtimeMs index', () => {
  let tmpDir;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-store-test-'));
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('indexes all fixture sessions and skips re-parsing unchanged files on subsequent scan', async () => {
    const storePath = path.join(tmpDir, 'index.json');
    let parseCalls = 0;
    const trackedParse = async (id, filePath) => {
      parseCalls += 1;
      return parseTranscriptFile(id, filePath);
    };

    const store1 = new TelemetryStore({ root: FIXTURES_ROOT, storePath, parseFile: trackedParse });
    const first = await store1.scan();
    assert.equal(first.ok, true);
    assert.equal(first.indexed, 8);
    assert.equal(first.parsed, 8);
    assert.equal(first.cached, 0);
    assert.equal(parseCalls, 8);

    const store2 = new TelemetryStore({ root: FIXTURES_ROOT, storePath, parseFile: trackedParse });
    const second = await store2.scan();
    assert.equal(second.ok, true);
    assert.equal(second.indexed, 8);
    assert.equal(second.parsed, 0);
    assert.equal(second.cached, 8);
    assert.equal(parseCalls, 8);
  });

  it('re-parses only files whose mtimeMs changes and removes deleted sessions', async () => {
    const brainCopy = path.join(tmpDir, 'brain-copy');
    const storePath = path.join(tmpDir, 'copy-index.json');

    const convADir = path.join(brainCopy, 'conv-a', '.system_generated', 'logs');
    const convBDir = path.join(brainCopy, 'conv-b', '.system_generated', 'logs');
    await fs.mkdir(convADir, { recursive: true });
    await fs.mkdir(convBDir, { recursive: true });

    const convAFile = path.join(convADir, 'transcript.jsonl');
    const convBFile = path.join(convBDir, 'transcript.jsonl');

    const line1 = JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-10T10:00:00Z',
      model: 'gemini-2.5-flash',
      input_tokens: 1000,
      cache_read_tokens: 0,
      output_tokens: 100
    });
    await fs.writeFile(convAFile, `${line1}\n`, 'utf8');
    await fs.writeFile(convBFile, `${line1}\n`, 'utf8');

    const store = new TelemetryStore({ root: brainCopy, storePath });
    const r1 = await store.scan();
    assert.equal(r1.indexed, 2);
    assert.equal(r1.parsed, 2);

    const line2 = JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-10T10:00:15Z',
      model: 'gemini-2.5-flash',
      input_tokens: 500,
      cache_read_tokens: 1000,
      output_tokens: 200
    });
    await fs.appendFile(convAFile, `${line2}\n`, 'utf8');
    const futureTime = new Date(Date.now() + 5000);
    await fs.utimes(convAFile, futureTime, futureTime);

    const r2 = await store.scan();
    assert.equal(r2.indexed, 2);
    assert.equal(r2.parsed, 1);
    assert.equal(r2.cached, 1);
    assert.equal(store.getSessionById('conv-a').turns, 2);
    assert.equal(store.getSessionById('conv-a').total_tokens, 2800);

    await fs.rm(path.join(brainCopy, 'conv-b'), { recursive: true, force: true });
    const r3 = await store.scan();
    assert.equal(r3.indexed, 1);
    assert.equal(r3.removed, 1);
    assert.equal(store.getSessionById('conv-b'), null);
  });
});
