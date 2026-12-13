import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { discoverTranscripts, parseTranscriptFile } from '../src/parser.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

test('discoverTranscripts finds all 8 fixture sessions in sorted order', async () => {
  const discovered = await discoverTranscripts(FIXTURES_ROOT);
  assert.equal(discovered.length, 8);
  assert.deepEqual(
    discovered.map((d) => d.sessionId),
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

test('parseTranscriptFile handles corrupted JSONL lines in conv-001', async () => {
  const filePath = path.join(
    FIXTURES_ROOT,
    'conv-001',
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const session = await parseTranscriptFile('conv-001', filePath);

  assert.equal(session.id, 'conv-001');
  assert.equal(session.corruptedLines, 1);
  assert.equal(session.stepCount, 9);
  assert.equal(session.turnCount, 4);
  assert.equal(session.model, 'gemini-4-neon-high');
  assert.deepEqual(session.models, ['gemini-4-neon-high']);
  assert.equal(session.inputTokens, 16_800);
  assert.equal(session.cacheReadTokens, 41_700);
  assert.equal(session.outputTokens, 2_520);
  assert.equal(session.totalTokens, 61_020);
  assert.equal(session.toolCallCount, 4);
  assert.equal(session.promptPreview, 'Synthetic benchmark prompt for conv-001');
});

test('parseTranscriptFile handles multi-model sessions in conv-006', async () => {
  const filePath = path.join(
    FIXTURES_ROOT,
    'conv-006',
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const session = await parseTranscriptFile('conv-006', filePath);

  assert.deepEqual(session.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
  assert.equal(session.model, 'gemini-4-neon-high');
  assert.equal(session.turnCount, 2);
  assert.equal(session.inputTokens, 23_500);
  assert.equal(session.cacheReadTokens, 0);
  assert.equal(session.outputTokens, 1_390);
});

test('parseTranscriptFile tracks truncated_fields in conv-007', async () => {
  const filePath = path.join(
    FIXTURES_ROOT,
    'conv-007',
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const session = await parseTranscriptFile('conv-007', filePath);

  assert.equal(session.truncatedSteps, 3);
  assert.deepEqual(session.steps[0].truncatedFields, ['content']);
});

test('parseTranscriptFile handles empty 0-byte transcript in conv-008', async () => {
  const filePath = path.join(
    FIXTURES_ROOT,
    'conv-008',
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const session = await parseTranscriptFile('conv-008', filePath);

  assert.equal(session.id, 'conv-008');
  assert.equal(session.stepCount, 0);
  assert.equal(session.turnCount, 0);
  assert.equal(session.totalTokens, 0);
  assert.equal(session.costUsd, 0);
  assert.equal(session.model, 'unknown');
  assert.deepEqual(session.models, []);
  assert.equal(session.startedAt, null);
});
