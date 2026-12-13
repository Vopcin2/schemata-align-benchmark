import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeCacheHitRatio, parseTranscriptContent, parseTranscriptFile } from '../src/parser.mjs';

const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';

function fixtureTranscript(id) {
  return path.join(FIXTURES_ROOT, id, '.system_generated', 'logs', 'transcript.jsonl');
}

describe('parser', () => {
  it('parses conv-001 with malformed line and computes exact totals and steps', async () => {
    const session = await parseTranscriptFile('conv-001', fixtureTranscript('conv-001'));

    assert.equal(session.id, 'conv-001');
    assert.equal(session.turns, 4);
    assert.equal(session.input_tokens, 16800);
    assert.equal(session.cache_read_tokens, 41700);
    assert.equal(session.output_tokens, 2520);
    assert.equal(session.total_tokens, 61020);
    assert.equal(session.cache_hit_ratio, computeCacheHitRatio(16800, 41700));
    assert.deepEqual(session.models, ['gemini-4-neon-high']);
    assert.equal(session.skipped_lines, 1);
    assert.equal(session.duration_sec, 65);
    assert.equal(session.created_at, '2026-12-10T10:00:00Z');
    assert.equal(session.steps.length, 4);
    assert.equal(session.steps[0].type, 'PLANNER_RESPONSE');
    assert.equal(session.steps[3].step_index, 8);
  });

  it('parses conv-006 multi-model transcript cleanly', async () => {
    const session = await parseTranscriptFile('conv-006', fixtureTranscript('conv-006'));

    assert.equal(session.turns, 2);
    assert.deepEqual(session.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(session.input_tokens, 23500);
    assert.equal(session.cache_read_tokens, 0);
    assert.equal(session.output_tokens, 1390);
    assert.equal(session.total_tokens, 24890);
    assert.equal(session.cache_hit_ratio, 0);
    assert.equal(session.duration_sec, 24);
  });

  it('handles empty transcript file conv-008 cleanly', async () => {
    const session = await parseTranscriptFile('conv-008', fixtureTranscript('conv-008'));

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

  it('skips non-object JSON lines and blank lines without failing', () => {
    const raw = [
      '',
      '   ',
      'not json',
      '[1, 2, 3]',
      '"just a string"',
      '{"type":"PLANNER_RESPONSE","created_at":"2026-12-12T00:00:00Z","model":"m1","input_tokens":100,"cache_read_tokens":300,"output_tokens":50}',
    ].join('\n');

    const session = parseTranscriptContent('synthetic', raw);
    assert.equal(session.turns, 1);
    assert.equal(session.skipped_lines, 3);
    assert.equal(session.total_tokens, 450);
    assert.equal(session.cache_hit_ratio, 0.75);
  });
});
