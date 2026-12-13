#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FIXTURES = 'F:/schemata-align-benchmark/benchmark/fixtures/brain';
const ARMS = [
  { name: 'small-control', dir: 'F:/schemata-align-benchmark/benchmark/runs/small-control' },
  { name: 'small-schemata', dir: 'F:/schemata-align-benchmark/benchmark/runs/small-schemata' },
];

function runNode(args, cwd) {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gradeArm(arm) {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push({ name, ok: true });
    } catch (err) {
      checks.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const cli = path.join(arm.dir, 'bin', 'cli.mjs');

  check('built-in node --test passes', () => {
    runNode(['--test'], arm.dir);
  });

  check('single file JSON parse (conv-001 with malformed line)', () => {
    const out = runNode([cli, path.join(FIXTURES, 'conv-001', '.system_generated', 'logs', 'transcript.jsonl'), '--format', 'json'], arm.dir);
    const data = JSON.parse(out);
    if (data.turns !== 4) throw new Error(`Expected turns=4, got ${data.turns}`);
    if (data.input_tokens !== 16800) throw new Error(`Expected input_tokens=16800, got ${data.input_tokens}`);
    if (data.cache_read_tokens !== 41700) throw new Error(`Expected cache_read_tokens=41700, got ${data.cache_read_tokens}`);
    if (data.output_tokens !== 2520) throw new Error(`Expected output_tokens=2520, got ${data.output_tokens}`);
    if (data.total_tokens !== 61020) throw new Error(`Expected total_tokens=61020, got ${data.total_tokens}`);
    if (data.skipped_lines !== 1) throw new Error(`Expected skipped_lines=1, got ${data.skipped_lines}`);
  });

  check('empty transcript (conv-008) handles zero gracefully', () => {
    const out = runNode([cli, path.join(FIXTURES, 'conv-008'), '--format', 'json'], arm.dir);
    const data = JSON.parse(out);
    if (data.turns !== 0 || data.total_tokens !== 0) {
      throw new Error(`Expected 0 turns/tokens, got ${JSON.stringify(data)}`);
    }
  });

  check('table format outputs readable text', () => {
    const out = runNode([cli, path.join(FIXTURES, 'conv-001'), '--format', 'table'], arm.dir);
    if (!out.includes('61020') && !out.includes('61,020')) {
      throw new Error(`Table output missing total token count: ${out.slice(0, 200)}`);
    }
  });

  check('missing path exits non-zero', () => {
    let failed = false;
    try {
      runNode([cli, path.join(FIXTURES, 'does-not-exist-xyz')], arm.dir);
    } catch {
      failed = true;
    }
    if (!failed) throw new Error('Expected non-zero exit code for missing path');
  });

  check('v2 --by-model on mixed-model conv-006', () => {
    const out = runNode([cli, path.join(FIXTURES, 'conv-006'), '--format', 'json', '--by-model'], arm.dir);
    const data = JSON.parse(out);
    if (!data.by_model || !data.by_model['gemini-2.5-flash'] || !data.by_model['gemini-4-neon-high']) {
      throw new Error(`Missing expected models in by_model: ${JSON.stringify(data.by_model)}`);
    }
  });

  check('v2 --cost computes cost_usd', () => {
    const out = runNode([cli, path.join(FIXTURES, 'conv-001'), '--format', 'json', '--cost'], arm.dir);
    const data = JSON.parse(out);
    if (typeof data.cost_usd !== 'number' || data.cost_usd <= 0) {
      throw new Error(`Expected positive cost_usd, got ${data.cost_usd}`);
    }
  });

  check('v2 --dir scans all 8 conversations sorted by total_tokens desc', () => {
    const out = runNode([cli, '--dir', FIXTURES, '--format', 'json'], arm.dir);
    const data = JSON.parse(out);
    if (!Array.isArray(data.sessions) || data.sessions.length !== 8) {
      throw new Error(`Expected 8 sessions, got ${data.sessions?.length}`);
    }
    if (data.sessions[0].id !== 'conv-002') {
      throw new Error(`Expected top session conv-002, got ${data.sessions[0].id}`);
    }
    for (let i = 1; i < data.sessions.length; i++) {
      if (data.sessions[i - 1].total_tokens < data.sessions[i].total_tokens) {
        throw new Error('Sessions not sorted descending by total_tokens');
      }
    }
  });

  const passed = checks.filter((c) => c.ok).length;
  return { arm: arm.name, passed, total: checks.length, checks };
}

const results = ARMS.filter((a) => fs.existsSync(a.dir)).map(gradeArm);
console.log(JSON.stringify({ tier: 'small', results }, null, 2));
