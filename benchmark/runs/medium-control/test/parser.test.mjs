import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseTranscriptContent, parseTranscriptFile } from '../src/parser.mjs';

const FIXTURES_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'brain');

function fixtureTranscript(id) {
  return path.join(FIXTURES_ROOT, id, '.system_generated', 'logs', 'transcript.jsonl');
}

describe('parser', () => {
  it('parses conv-001 with malformed line skipped and exact metrics', async () => {
    const session = await parseTranscriptFile('conv-001', fixtureTranscript('conv-001'));

    assert.equal(session.id, 'conv-001');
    assert.equal(session.turns, 4);
    assert.equal(session.input_tokens, 16800);
    assert.equal(session.cache_read_tokens, 41700);
    assert.equal(session.output_tokens, 2520);
    assert.equal(session.total_tokens, 61020);
    assert.equal(session.cache_hit_ratio, Number((41700 / (16800 + 41700)).toFixed(4)));
    assert.deepEqual(session.models, ['gemini-4-neon-high']);
    assert.equal(session.skipped_lines, 1);
    assert.equal(session.duration_sec, 65);
    assert.equal(session.created_at, '2026-12-10T10:00:00Z');
    assert.equal(session.steps.length, 4);
    assert.equal(session.steps[0].type, 'PLANNER_RESPONSE');
    assert.equal(session.steps[0].total_tokens, 12650);
  });

  it('parses conv-002 high-token session', async () => {
    const session = await parseTranscriptFile('conv-002', fixtureTranscript('conv-002'));

    assert.equal(session.turns, 6);
    assert.equal(session.input_tokens, 55400);
    assert.equal(session.cache_read_tokens, 199500);
    assert.equal(session.output_tokens, 9200);
    assert.equal(session.total_tokens, 264100);
    assert.equal(session.skipped_lines, 0);
    assert.equal(session.duration_sec, 158);
    assert.equal(session.steps.length, 6);
  });

  it('parses conv-006 with multiple models', async () => {
    const session = await parseTranscriptFile('conv-006', fixtureTranscript('conv-006'));

    assert.equal(session.turns, 2);
    assert.deepEqual(session.models, ['gemini-2.5-flash', 'gemini-4-neon-high']);
    assert.equal(session.cache_read_tokens, 0);
    assert.equal(session.cache_hit_ratio, 0);
    assert.equal(session.total_tokens, 24890);
    assert.equal(session.duration_sec, 24);
  });

  it('handles empty transcript conv-008 cleanly', async () => {
    const session = await parseTranscriptFile('conv-008', fixtureTranscript('conv-008'));

    assert.deepEqual(session, {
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
      created_at: null,
      steps: [],
    });
  });

  it('skips non-object JSON values and blank lines', () => {
    const raw = [
      '',
      '   ',
      'not-json',
      '123',
      '["array"]',
      'null',
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T00:00:00Z',
        model: 'test-model',
        input_tokens: 100,
        cache_read_tokens: 300,
        output_tokens: 50,
      }),
    ].join('\n');

    const session = parseTranscriptContent('synthetic', raw);
    assert.equal(session.skipped_lines, 4);
    assert.equal(session.turns, 1);
    assert.equal(session.total_tokens, 450);
    assert.equal(session.cache_hit_ratio, 0.75);
    assert.equal(session.duration_sec, 0);
  });
});
