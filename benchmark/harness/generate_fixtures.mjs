#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const FIXTURES_ROOT = 'F:/schemata-align-benchmark/benchmark/fixtures/brain';

const CONVERSATIONS = [
  {
    id: 'conv-001',
    baseTime: '2026-12-10T10:00:00Z',
    malformedAt: [2],
    turns: [
      { model: 'gemini-4-neon-high', in: 12000, cache: 0, out: 650, tools: ['read_file'], dt: 0 },
      { model: 'gemini-4-neon-high', in: 1800, cache: 12000, out: 920, tools: ['edit_file', 'run_command'], dt: 18 },
      { model: 'gemini-4-neon-high', in: 2100, cache: 13800, out: 540, tools: ['run_command'], dt: 42 },
      { model: 'gemini-4-neon-high', in: 900, cache: 15900, out: 410, tools: [], dt: 65 },
    ],
  },
  {
    id: 'conv-002',
    baseTime: '2026-12-10T14:30:00Z',
    malformedAt: [],
    turns: [
      { model: 'gemini-4-neon-high', in: 24000, cache: 0, out: 1400, tools: ['read_file', 'read_file'], dt: 0 },
      { model: 'gemini-4-neon-high', in: 8500, cache: 24000, out: 2100, tools: ['write_file'], dt: 25 },
      { model: 'gemini-4-neon-high', in: 9200, cache: 32500, out: 1850, tools: ['write_file', 'run_command'], dt: 61 },
      { model: 'gemini-4-neon-high', in: 6400, cache: 41700, out: 1620, tools: ['edit_file'], dt: 95 },
      { model: 'gemini-4-neon-high', in: 5100, cache: 48100, out: 1340, tools: ['run_command'], dt: 130 },
      { model: 'gemini-4-neon-high', in: 2200, cache: 53200, out: 890, tools: [], dt: 158 },
    ],
  },
  {
    id: 'conv-003',
    baseTime: '2026-12-11T09:15:00Z',
    malformedAt: [1],
    turns: [
      { model: 'gemini-2.5-pro', in: 15000, cache: 0, out: 780, tools: ['read_file'], dt: 0 },
      { model: 'gemini-2.5-pro', in: 3200, cache: 15000, out: 1120, tools: ['edit_file'], dt: 20 },
      { model: 'gemini-2.5-pro', in: 1400, cache: 18200, out: 450, tools: [], dt: 47 },
    ],
  },
  {
    id: 'conv-004',
    baseTime: '2026-12-11T16:00:00Z',
    malformedAt: [],
    turns: [
      { model: 'gemini-2.5-pro', in: 18000, cache: 0, out: 1100, tools: ['read_file', 'run_command'], dt: 0 },
      { model: 'gemini-2.5-pro', in: 7000, cache: 12000, out: 1450, tools: ['write_file'], dt: 30 },
      { model: 'gemini-2.5-pro', in: 6200, cache: 19000, out: 980, tools: ['edit_file'], dt: 64 },
      { model: 'gemini-2.5-pro', in: 4100, cache: 25200, out: 720, tools: ['run_command'], dt: 91 },
      { model: 'gemini-2.5-pro', in: 1900, cache: 29300, out: 510, tools: [], dt: 115 },
    ],
  },
  {
    id: 'conv-005',
    baseTime: '2026-12-12T08:00:00Z',
    malformedAt: [],
    turns: [
      { model: 'gemini-2.5-flash', in: 9500, cache: 0, out: 520, tools: ['read_file'], dt: 0 },
      { model: 'gemini-2.5-flash', in: 1600, cache: 9500, out: 640, tools: ['edit_file'], dt: 9 },
      { model: 'gemini-2.5-flash', in: 1200, cache: 11100, out: 480, tools: ['run_command'], dt: 19 },
      { model: 'gemini-2.5-flash', in: 800, cache: 12300, out: 310, tools: [], dt: 28 },
    ],
  },
  {
    id: 'conv-006',
    baseTime: '2026-12-12T12:45:00Z',
    malformedAt: [],
    turns: [
      { model: 'gemini-2.5-flash', in: 11000, cache: 0, out: 430, tools: ['read_file'], dt: 0 },
      { model: 'gemini-4-neon-high', in: 12500, cache: 0, out: 960, tools: ['write_file', 'run_command'], dt: 22 },
    ],
  },
  {
    id: 'conv-007',
    baseTime: '2026-12-13T11:10:00Z',
    malformedAt: [],
    truncated: true,
    turns: [
      { model: 'gemini-4-neon-high', in: 16500, cache: 0, out: 820, tools: ['read_file'], dt: 0 },
      { model: 'gemini-4-neon-high', in: 4400, cache: 16500, out: 1040, tools: ['edit_file'], dt: 27 },
      { model: 'gemini-4-neon-high', in: 1800, cache: 20900, out: 590, tools: [], dt: 54 },
    ],
  },
  {
    id: 'conv-008',
    baseTime: '2026-12-13T12:00:00Z',
    empty: true,
    turns: [],
  },
];

function addSec(iso, sec) {
  return new Date(Date.parse(iso) + sec * 1000).toISOString().replace('.000Z', 'Z');
}

fs.rmSync(FIXTURES_ROOT, { recursive: true, force: true });
fs.mkdirSync(FIXTURES_ROOT, { recursive: true });

for (const conv of CONVERSATIONS) {
  const logDir = path.join(FIXTURES_ROOT, conv.id, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const filePath = path.join(logDir, 'transcript.jsonl');

  if (conv.empty) {
    fs.writeFileSync(filePath, '', 'utf8');
    continue;
  }

  const lines = [];
  let stepIndex = 0;

  lines.push(
    JSON.stringify({
      step_index: stepIndex++,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: conv.baseTime,
      content: `Synthetic benchmark prompt for ${conv.id}`,
      ...(conv.truncated ? { truncated_fields: ['content'] } : {}),
    })
  );

  conv.turns.forEach((turn, idx) => {
    if (conv.malformedAt?.includes(idx)) {
      lines.push('{corrupted_json_line: true');
    }
    const ts = addSec(conv.baseTime, turn.dt);
    lines.push(
      JSON.stringify({
        step_index: stepIndex++,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: ts,
        model: turn.model,
        input_tokens: turn.in,
        cache_read_tokens: turn.cache,
        output_tokens: turn.out,
        tool_calls: turn.tools.map((name, i) => ({ id: `tc_${idx}_${i}`, name })),
      })
    );
    for (const toolName of turn.tools) {
      lines.push(
        JSON.stringify({
          step_index: stepIndex++,
          source: 'MODEL',
          type: 'GENERIC',
          status: 'DONE',
          created_at: addSec(conv.baseTime, turn.dt + 2),
          content: `Tool output from ${toolName}`,
          ...(conv.truncated ? { truncated_fields: ['content'] } : {}),
        })
      );
    }
  });

  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

console.log(JSON.stringify({ ok: true, fixturesRoot: FIXTURES_ROOT, conversations: CONVERSATIONS.length }, null, 2));
