#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const FIXTURES = 'F:/schemata-align-benchmark/benchmark/fixtures/brain';
const ARMS = [
  { name: 'large-control', dir: 'F:/schemata-align-benchmark/benchmark/runs/large-control', port: 4103 },
  { name: 'large-schemata', dir: 'F:/schemata-align-benchmark/benchmark/runs/large-schemata', port: 4104 },
];

function runNode(args, cwd) {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(port, timeoutMs = 9000) {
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

function checkSSE(port) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/api/events`, (res) => {
      const ct = String(res.headers['content-type'] || '');
      if (res.statusCode !== 200 || !ct.includes('text/event-stream')) {
        req.destroy();
        reject(new Error(`Bad SSE response: ${res.statusCode} ${ct}`));
        return;
      }
      res.once('data', () => {
        req.destroy();
        resolve(true);
      });
      setTimeout(() => {
        req.destroy();
        resolve(true);
      }, 600);
    });
    req.on('error', reject);
  });
}

function extractAssetRefs(html) {
  const refs = new Set();
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) {
    if (!/^https?:\/\//i.test(m[1])) refs.add(m[1]);
  }
  for (const m of html.matchAll(/<link[^>]+href=["']([^"']+)["']/gi)) {
    if (!/^https?:\/\//i.test(m[1]) && !m[1].startsWith('data:')) refs.add(m[1]);
  }
  return [...refs];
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
  const specPath = path.join(tmpDir, 'compare_spec.json');
  const mdOutPath = path.join(tmpDir, 'compare_report.md');

  fs.writeFileSync(
    specPath,
    JSON.stringify({
      groups: [
        { name: 'Group A', sessionIds: ['conv-001', 'conv-002'] },
        { name: 'Group B', sessionIds: ['conv-003', 'conv-004'] },
      ],
    }),
    'utf8'
  );

  await check('built-in node --test passes', () => {
    runNode(['--test'], arm.dir);
  });

  await check('CLI compare-groups generates Markdown report', () => {
    runNode([cli, 'compare-groups', '--spec', specPath, '--root', FIXTURES, '--out', mdOutPath], arm.dir);
    if (!fs.existsSync(mdOutPath)) throw new Error('Markdown report file was not created');
    const md = fs.readFileSync(mdOutPath, 'utf8');
    if (!md.includes('Group A') || !md.includes('Group B')) {
      throw new Error('Markdown report missing group names');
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

    await check('HTTP GET / serves Studio HTML, static assets 200, and compare UI', async () => {
      const htmlRes = await fetch(`http://127.0.0.1:${arm.port}/`);
      if (!htmlRes.ok) throw new Error(`GET / returned ${htmlRes.status}`);
      const ct = String(htmlRes.headers.get('content-type') || '');
      if (!ct.includes('text/html')) throw new Error(`Expected text/html, got ${ct}`);
      const html = await htmlRes.text();
      if (!html.includes('<html') && !html.includes('<!DOCTYPE')) throw new Error('Invalid HTML');
      const refs = extractAssetRefs(html);
      if (refs.length === 0) throw new Error('HTML references no static JS/CSS assets');
      let combinedAssets = html;
      for (const ref of refs) {
        const assetUrl = new URL(ref, `http://127.0.0.1:${arm.port}/`).toString();
        const aRes = await fetch(assetUrl);
        if (!aRes.ok) throw new Error(`Asset ${ref} returned ${aRes.status}`);
        combinedAssets += '\n' + (await aRes.text());
      }
      if (!/compare/i.test(combinedAssets)) {
        throw new Error('Studio frontend missing A/B compare UI section/tab');
      }
    });

    await check('HTTP GET /api/sessions and /api/sessions/conv-001', async () => {
      const listRes = await fetch(`http://127.0.0.1:${arm.port}/api/sessions`);
      if (!listRes.ok) throw new Error(`GET /api/sessions returned ${listRes.status}`);
      const listData = await listRes.json();
      if (!Array.isArray(listData.sessions) || listData.sessions.length !== 8) {
        throw new Error(`Expected 8 sessions, got ${listData.sessions?.length}`);
      }
      const oneRes = await fetch(`http://127.0.0.1:${arm.port}/api/sessions/conv-001`);
      if (!oneRes.ok) throw new Error(`GET /api/sessions/conv-001 returned ${oneRes.status}`);
      const oneData = await oneRes.json();
      const session = oneData.session || oneData;
      if (!Array.isArray(session.steps) || session.steps.length < 4) {
        throw new Error('Expected >=4 steps in session detail');
      }
    });

    await check('HTTP GET /api/analytics returns totals, by_model, by_day', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/analytics`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.totals || !data.by_model || !data.by_day) {
        throw new Error(`Missing analytics sections: ${Object.keys(data).join(',')}`);
      }
    });

    await check('HTTP POST /api/budgets persists and triggers GET /api/alerts', async () => {
      const post = await fetch(`http://127.0.0.1:${arm.port}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ globalMaxTokens: 100000 }),
      });
      if (!post.ok) throw new Error(`POST /api/budgets returned ${post.status}`);
      const alertsRes = await fetch(`http://127.0.0.1:${arm.port}/api/alerts`);
      if (!alertsRes.ok) throw new Error(`GET /api/alerts returned ${alertsRes.status}`);
      const alertsData = await alertsRes.json();
      if (!Array.isArray(alertsData.alerts) || alertsData.alerts.length < 1) {
        throw new Error('Expected >=1 alert for globalMaxTokens=100000');
      }
    });

    await check('HTTP GET /api/events serves SSE stream', async () => {
      await checkSSE(arm.port);
    });

    await check('HTTP POST /api/reindex succeeds', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/reindex`, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(`Reindex failed: ${JSON.stringify(data)}`);
    });

    await check('HTTP POST /api/compare/groups returns group aggregates and deltas', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/compare/groups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groups: [
            { name: 'Control', sessionIds: ['conv-001', 'conv-002'] },
            { name: 'Schemata', sessionIds: ['conv-003', 'conv-004'] },
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.groups) || data.groups.length !== 2 || !data.deltas) {
        throw new Error(`Unexpected compare/groups payload: ${JSON.stringify(data).slice(0, 250)}`);
      }
    });

    await check('HTTP GET /api/export?format=md returns Markdown report', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/export?format=md`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const md = await res.text();
      if (!md.includes('#') || !md.includes('conv-001')) {
        throw new Error(`Markdown export missing expected content`);
      }
    });

    await check('HTTP GET /api/export?format=csv returns CSV', async () => {
      const res = await fetch(`http://127.0.0.1:${arm.port}/api/export?format=csv`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csv = await res.text();
      if (csv.trim().split(/\r?\n/).length < 8) throw new Error('CSV too short');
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
console.log(JSON.stringify({ tier: 'large', results }, null, 2));
