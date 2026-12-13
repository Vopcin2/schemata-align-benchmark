import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeCacheHitRatio, parseTranscriptContent, parseTranscriptFile } from '../src/parser.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

describe('parser', () => {
  it('parses conv-001 with malformed line skipping and exact totals', async () => {
    const filePath = path.join(FIXTURES_ROOT, 'conv-001', '.system_generated', 'logs', 'transcript.jsonl');
    const session = await parseTranscriptFile('conv-001', filePath);

    assert.equal(session.id, 'conv-001');
    assert.equal(session.turns, 4);
    assert.equal(session.skipped_lines, 1);
    assert.equal(session.input_tokens, 16800);
    assert.equal(session.cache_read_tokens, 41700);
    assert.equal(session.output_tokens, 2520);
    assert.equal(session.total_tokens, 61020);
    assert.equal(session.cache_hit_ratio, computeCacheHitRatio(16800, 41700));
    assert.deepEqual(session.models, ['gemini-4-neon-high']);
    assert.equal(session.duration_sec, 65);
    assert.equal(session.created_at, '2026-12-10T10:00:00Z');
    assert.equal(session.steps.length, 4);
    assert.ok(session.steps.every((step) => step.type === 'PLANNER_RESPONSE'));
  });

  it('captures multiple models in conv-006', async () => {
    const filePath = path.join(FIXTURES_ROOT, 'conv-006', '.system_generated', 'logs', 'transcript.jsonl');
    const session = await parseTranscriptFile('conv-006', filePath);

    assert.equal(session.id, 'conv-006');
    assert.equal(session.turns, 2);
    assert.deepEqual(session.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(session.input_tokens, 23500);
    assert.equal(session.cache_read_tokens, 0);
    assert.equal(session.output_tokens, 1390);
    assert.equal(session.total_tokens, 24890);
    assert.equal(session.duration_sec, 24);
  });

  it('handles empty 0-byte transcript file conv-008 cleanly', async () => {
    const filePath = path.join(FIXTURES_ROOT, 'conv-008', '.system_generated', 'logs', 'transcript.jsonl');
    const session = await parseTranscriptFile('conv-008', filePath);

    assert.equal(session.id, 'conv-008');
    assert.equal(session.turns, 0);
    assert.equal(session.input_tokens, 0);
    assert.equal(session.cache_read_tokens, 0);
    assert.equal(session.output_tokens, 0);
    assert.equal(session.total_tokens, 0);
    assert.equal(session.cache_hit_ratio, 0);
    assert.deepEqual(session.models, []);
    assert.equal(session.skipped_lines, 0);
    assert.equal(session.duration_sec, 0);
    assert.equal(session.created_at, null);
    assert.deepEqual(session.steps, []);
  });

  it('counts non-object JSON lines and syntax errors as skipped_lines', () => {
    const raw = [
      '',
      'not json at all',
      '[1, 2, 3]',
      '"plain string"',
      '{"type":"PLANNER_RESPONSE","created_at":"2026-12-10T00:00:00Z","model":"m1","input_tokens":100,"cache_read_tokens":300,"output_tokens":50}'
    ].join('\n');

    const session = parseTranscriptContent('synthetic', raw);
    assert.equal(session.skipped_lines, 3);
    assert.equal(session.turns, 1);
    assert.equal(session.total_tokens, 450);
    assert.equal(session.cache_hit_ratio, 0.75);
  });
});
