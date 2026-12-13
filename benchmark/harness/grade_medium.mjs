#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const FIXTURES = 'F:/schemata-align-benchmark/benchmark/fixtures/brain';
const ARMS = [
  { name: 'medium-control', dir: 'F:/schemata-align-benchmark/benchmark/runs/medium-control', port: 4101 },
  { name: 'medium-schemata', dir: 'F:/schemata-align-benchmark/benchmark/runs/medium-schemata', port: 4102 },
];

function runNode(args, cwd) {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: 25000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server on port ${port} did not become healthy`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
  if (child.exitCode === null) {
    try {
      if (process.platform === 'win32' && child.pid) {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 1000))]);
  }
}

async function gradeArm(arm) {
  const checks = [];
  const check = async (name, fn) => {
    try {
      await fn();
      checks.push({ name, ok: true });
    } catch (err) {
      checks.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const cli = path.join(arm.dir, 'bin', 'cli.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `grade-${arm.name}-`));
  const storePath = path.join(tmpDir, 'index.json');

  await check('built-in node --test passes', () => {
    runNode(['--test'], arm.dir);
  });

  await check('CLI scan indexes 8 fixture sessions', () => {
    const out = runNode([cli, 'scan', '--root', FIXTURES, '--store', storePath], arm.dir);
    const data = JSON.parse(out);
    const count = data.indexed ?? data.sessions ?? data.count;
    if (count !== 8) throw new Error(`Expected 8 indexed, got ${out}`);
  });

  await check('CLI summary outputs JSON rollup', () => {
    const out = runNode([cli, 'summary', '--root', FIXTURES, '--store', storePath, '--format', 'json'], arm.dir);
    const data = JSON.parse(out);
    if (!data.totals || !data.by_model) throw new Error(`Missing totals/by_model: ${out.slice(0, 200)}`);
  });

  await check('CLI compare computes delta between conv-002 and conv-001', () => {
    const out = runNode([cli, 'compare', 'conv-002', 'conv-001', '--root', FIXTURES, '--store', storePath], arm.dir);
    const data = JSON.parse(out);
    if (!data.delta || typeof data.delta.total_tokens !== 'number') {
      throw new Error(`Invalid compare output: ${out.slice(0, 200)}`);
    }
  });

  const child = spawn(process.execPath, [cli, 'serve', '--root', FIXTURES, '--store', storePath, '--port', String(arm.port)], {
    cwd: arm.dir,
    stdio: 'ignore',
    windowsHide: true,
  });

  try {
    await check('HTTP GET /api/health', async () => {
      const data = await waitForHealth(arm.port);
      if (!data.ok) throw new Error(`Unhealthy: ${JSON.stringify(data)}`);
    });

    await check('HTTP GET /api/summary returns totals, by_model, by_day', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/summary`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.totals || !data.by_model || !data.by_day) {
        throw new Error(`Missing summary keys: ${Object.keys(data).join(',')}`);
      }
    });

    await check('HTTP POST /api/reindex succeeds', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/reindex`, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(`Reindex failed: ${JSON.stringify(data)}`);
    });

    await check('HTTP GET /api/sessions with filter and sort', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/sessions?model=gemini-4-neon-high&sort=total_tokens`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.sessions) || data.sessions.length < 3) {
        throw new Error(`Expected >=3 gemini-4-neon-high sessions, got ${data.sessions?.length}`);
      }
    });

    await check('HTTP GET /api/sessions/conv-001 returns step timeline', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/sessions/conv-001`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const session = data.session || data;
      if (!Array.isArray(session.steps) || session.steps.length < 4) {
        throw new Error(`Expected >=4 steps in timeline`);
      }
    });

    await check('HTTP POST /api/budgets persists and triggers GET /api/alerts', async () => {
      const post = await fetch(`http://127.0.0.1:${arm.port}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ globalMaxTokens: 100000 }),
      });
      if (!post.ok) throw new Error(`POST /api/budgets failed: ${post.status}`);
      const getB = await fetch(`http://127.0.0.1:${arm.port}/api/budgets`);
      if (!getB.ok) throw new Error(`GET /api/budgets failed: ${getB.status}`);
      const alertsRes = await fetch(`http://127.0.0.1:${arm.port}/api/alerts`);
      const alertsData = await alertsRes.json();
      if (!Array.isArray(alertsData.alerts) || alertsData.alerts.length < 1) {
        throw new Error(`Expected >=1 budget alert with threshold 100000`);
      }
    });

    await check('HTTP GET /api/compare?a=conv-002&b=conv-001', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/compare?a=conv-002&b=conv-001`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.delta || typeof data.delta.total_tokens !== 'number') {
        throw new Error(`Missing delta.total_tokens`);
      }
    });

    await check('HTTP GET /api/export?format=csv returns CSV with header', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/export?format=csv`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const lines = text.trim().split(/\r?\n/);
      if (lines.length < 8) throw new Error(`Expected >=8 CSV lines, got ${lines.length}`);
    });
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.ok).length;
  return { arm: arm.name, passed, total: checks.length, checks };
}

const results = [];
for (const arm of ARMS.filter((a) => fs.existsSync(a.dir))) {
  results.push(await gradeArm(arm));
}
console.log(JSON.stringify({ tier: 'medium', results }, null, 2));
