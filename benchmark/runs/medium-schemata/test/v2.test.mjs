import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { compareSessions, computeAlerts, formatSessionsCsv } from '../src/analytics.mjs';
import { BudgetStore, deriveBudgetPath, estimateSessionCostUsd } from '../src/budgets.mjs';
import { startServer } from '../src/server.mjs';
import { TelemetryStore } from '../src/store.mjs';

const execFileAsync = promisify(execFile);
const FIXTURES_ROOT = 'F:\\schemata-align-benchmark\\benchmark\\fixtures\\brain';
const CLI_PATH = path.resolve(import.meta.dirname, '..', 'bin', 'cli.mjs');

describe('v2 Budgets, Dynamic Alerts, Compare & Export', () => {
  let tempDir;
  let storePath;
  let store;
  let server;
  let baseUrl;

  before(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'telemetry-v2-test-'));
    storePath = path.join(tempDir, 'v2-index.json');
    store = new TelemetryStore({ rootDir: FIXTURES_ROOT, storePath });
    await store.scan();

    const started = await startServer({ store, port: 0, host: '127.0.0.1' });
    server = started.server;
    baseUrl = started.url;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await rm(tempDir, { recursive: true, force: true });
  });

  describe('Persisted Budgets + Dynamic Alerts', () => {
    it('GET /api/budgets returns default empty budgets before any POST', async () => {
      const res = await fetch(`${baseUrl}/api/budgets`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      const body = await res.json();
      assert.deepEqual(body, { perModel: {} });
    });

    it('POST /api/budgets persists budget JSON next to index store and evaluates dynamic alerts', async () => {
      const budgetPayload = {
        globalMaxTokens: 100000,
        globalMaxCostUsd: 0.2,
        perModel: {
          'gemini-2.5-flash': { maxTokens: 10000 },
          'gemini-2.5-pro': { maxCostUsd: 0.05 },
        },
      };

      const postRes = await fetch(`${baseUrl}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(budgetPayload),
      });
      assert.equal(postRes.status, 200);
      const saved = await postRes.json();
      assert.deepEqual(saved, budgetPayload);

      // Verify persisted file sits next to index store
      const expectedBudgetPath = deriveBudgetPath(storePath);
      assert.equal(path.dirname(expectedBudgetPath), path.dirname(storePath));
      const fileStat = await stat(expectedBudgetPath);
      assert.equal(fileStat.isFile(), true);
      const diskJson = JSON.parse(await readFile(expectedBudgetPath, 'utf8'));
      assert.deepEqual(diskJson, budgetPayload);

      // GET /api/budgets reads persisted budgets back
      const getRes = await fetch(`${baseUrl}/api/budgets`);
      assert.equal(getRes.status, 200);
      assert.deepEqual(await getRes.json(), budgetPayload);

      // GET /api/alerts dynamically evaluates persisted global + perModel budgets
      const alertsRes = await fetch(`${baseUrl}/api/alerts`);
      assert.equal(alertsRes.status, 200);
      const { alerts } = await alertsRes.json();
      assert.ok(Array.isArray(alerts));

      const globalTokenAlerts = alerts.filter((a) => a.type === 'TOKEN_THRESHOLD_EXCEEDED');
      assert.deepEqual(
        globalTokenAlerts.map((a) => a.id),
        ['conv-002', 'conv-004'],
      );
      assert.equal(globalTokenAlerts[0].threshold, 100000);

      const globalCostAlerts = alerts.filter((a) => a.type === 'COST_THRESHOLD_EXCEEDED');
      assert.ok(globalCostAlerts.some((a) => a.id === 'conv-002'));
      assert.ok(globalCostAlerts.every((a) => a.cost_usd > 0.2));

      const flashTokenAlerts = alerts.filter(
        (a) => a.type === 'MODEL_TOKEN_BUDGET_EXCEEDED' && a.model === 'gemini-2.5-flash',
      );
      assert.ok(flashTokenAlerts.length >= 1);
      assert.ok(flashTokenAlerts.every((a) => a.total_tokens > 10000));

      const proCostAlerts = alerts.filter(
        (a) => a.type === 'MODEL_COST_BUDGET_EXCEEDED' && a.model === 'gemini-2.5-pro',
      );
      assert.ok(proCostAlerts.length >= 1);
      assert.ok(proCostAlerts.every((a) => a.cost_usd > 0.05));
    });

    it('persisted budgets survive server restart and evaluate alongside defaults when globalMaxTokens omitted', async () => {
      // Save only perModel budget (no globalMaxTokens)
      const perModelOnly = {
        perModel: {
          'gemini-2.5-flash': { maxTokens: 10000 },
        },
      };
      const postRes = await fetch(`${baseUrl}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(perModelOnly),
      });
      assert.equal(postRes.status, 200);

      // Start a fresh server instance against the same storePath
      const freshStore = new TelemetryStore({ rootDir: FIXTURES_ROOT, storePath });
      await freshStore.scan();
      const freshStarted = await startServer({ store: freshStore, port: 0, host: '127.0.0.1' });

      try {
        const resBudgets = await fetch(`${freshStarted.url}/api/budgets`);
        assert.equal(resBudgets.status, 200);
        assert.deepEqual(await resBudgets.json(), perModelOnly);

        const resAlerts = await fetch(`${freshStarted.url}/api/alerts`);
        assert.equal(resAlerts.status, 200);
        const { alerts } = await resAlerts.json();

        // Default 150k threshold still fires for conv-002
        const defaultTokenAlerts = alerts.filter((a) => a.type === 'TOKEN_THRESHOLD_EXCEEDED');
        assert.deepEqual(
          defaultTokenAlerts.map((a) => a.id),
          ['conv-002'],
        );
        // Plus perModel budget alert fires
        const modelAlerts = alerts.filter((a) => a.type === 'MODEL_TOKEN_BUDGET_EXCEEDED');
        assert.ok(modelAlerts.length >= 1);
      } finally {
        freshStarted.server.closeAllConnections();
        await new Promise((resolve) => freshStarted.server.close(resolve));
      }
    });

    it('rejects malformed or invalid budget payloads with 400', async () => {
      const badJson = await fetch(`${baseUrl}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-json',
      });
      assert.equal(badJson.status, 400);

      const negativeTokens = await fetch(`${baseUrl}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ globalMaxTokens: -5 }),
      });
      assert.equal(negativeTokens.status, 400);

      const badPerModel = await fetch(`${baseUrl}/api/budgets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ perModel: 'invalid' }),
      });
      assert.equal(badPerModel.status, 400);
    });

    it('unit tests BudgetStore and estimateSessionCostUsd directly', async () => {
      const budgetStore = new BudgetStore({ storePath });
      const loaded = await budgetStore.get();
      assert.ok(loaded.perModel['gemini-2.5-flash']);

      const conv2 = store.getSessionById('conv-002');
      const cost = estimateSessionCostUsd(conv2);
      assert.ok(cost > 0.3 && cost < 0.4);

      const evaluated = computeAlerts(store.getSessions(), {
        budgets: { globalMaxCostUsd: 0.3 },
      });
      assert.ok(evaluated.alerts.some((a) => a.type === 'COST_THRESHOLD_EXCEEDED' && a.id === 'conv-002'));
    });
  });

  describe('Session Comparison (HTTP + CLI)', () => {
    it('GET /api/compare returns exact a, b, delta, and pct_change', async () => {
      const res = await fetch(`${baseUrl}/api/compare?a=conv-002&b=conv-001`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /application\/json/);

      const body = await res.json();
      assert.equal(body.a.id, 'conv-002');
      assert.equal(body.b.id, 'conv-001');
      assert.equal(body.a.steps, undefined);
      assert.equal(body.b.steps, undefined);

      // Verify delta[k] = a[k] - b[k]
      assert.equal(body.delta.input_tokens, body.a.input_tokens - body.b.input_tokens);
      assert.equal(
        body.delta.cache_read_tokens,
        body.a.cache_read_tokens - body.b.cache_read_tokens,
      );
      assert.equal(body.delta.output_tokens, body.a.output_tokens - body.b.output_tokens);
      assert.equal(body.delta.total_tokens, body.a.total_tokens - body.b.total_tokens);
      assert.equal(body.delta.turns, body.a.turns - body.b.turns);
      assert.equal(
        body.delta.cache_hit_ratio,
        Number((body.a.cache_hit_ratio - body.b.cache_hit_ratio).toFixed(4)),
      );

      // Verify pct_change keys and math
      assert.deepEqual(Object.keys(body.pct_change).sort(), [
        'cache_read_tokens',
        'input_tokens',
        'output_tokens',
        'total_tokens',
        'turns',
      ]);
      for (const key of Object.keys(body.pct_change)) {
        const expected = Number((((body.a[key] - body.b[key]) / body.b[key]) * 100).toFixed(2));
        assert.equal(body.pct_change[key], expected);
      }
    });

    it('GET /api/compare handles zero baseline (conv-008) cleanly and returns 404 if missing', async () => {
      const zeroRes = await fetch(`${baseUrl}/api/compare?a=conv-001&b=conv-008`);
      assert.equal(zeroRes.status, 200);
      const zeroBody = await zeroRes.json();
      assert.equal(zeroBody.delta.total_tokens, zeroBody.a.total_tokens);
      assert.equal(zeroBody.pct_change.total_tokens, null);

      const sameZero = compareSessions(
        store.getSessionById('conv-008'),
        store.getSessionById('conv-008'),
      );
      assert.equal(sameZero.delta.total_tokens, 0);
      assert.equal(sameZero.pct_change.total_tokens, 0);

      const missingA = await fetch(`${baseUrl}/api/compare?a=no-such-id&b=conv-001`);
      assert.equal(missingA.status, 404);

      const missingB = await fetch(`${baseUrl}/api/compare?a=conv-001&b=no-such-id`);
      assert.equal(missingB.status, 404);

      const missingParam = await fetch(`${baseUrl}/api/compare?a=conv-001`);
      assert.equal(missingParam.status, 400);
    });

    it('CLI compare prints matching JSON and exits non-zero for missing session', async () => {
      const { stdout } = await execFileAsync(process.execPath, [
        CLI_PATH,
        'compare',
        'conv-002',
        'conv-001',
        '--root',
        FIXTURES_ROOT,
        '--store',
        storePath,
      ]);

      const cliBody = JSON.parse(stdout);
      const httpRes = await fetch(`${baseUrl}/api/compare?a=conv-002&b=conv-001`);
      const httpBody = await httpRes.json();
      assert.deepEqual(cliBody, httpBody);

      await assert.rejects(
        execFileAsync(process.execPath, [
          CLI_PATH,
          'compare',
          'conv-001',
          'missing-session',
          '--root',
          FIXTURES_ROOT,
          '--store',
          storePath,
        ]),
      );
    });
  });

  describe('Filtered Export (CSV & JSON)', () => {
    it('GET /api/export?format=csv returns text/csv with header + matching rows', async () => {
      const resAll = await fetch(`${baseUrl}/api/export?format=csv`);
      assert.equal(resAll.status, 200);
      assert.match(resAll.headers.get('content-type') || '', /text\/csv/);
      const csvAll = await resAll.text();
      const allLines = csvAll.trim().split(/\r?\n/);
      assert.equal(allLines.length, 9); // 1 header + 8 sessions
      assert.match(allLines[0], /^id,turns,input_tokens,cache_read_tokens,output_tokens,total_tokens/);

      // Filter by model and minTokens
      const resFiltered = await fetch(
        `${baseUrl}/api/export?format=csv&model=gemini-4-neon-high&minTokens=60000`,
      );
      assert.equal(resFiltered.status, 200);
      assert.match(resFiltered.headers.get('content-type') || '', /text\/csv/);
      const csvFiltered = await resFiltered.text();
      const filteredLines = csvFiltered.trim().split(/\r?\n/);
      // Matching sessions: conv-001 (61020), conv-002 (264100), conv-007 (70050)
      assert.equal(filteredLines.length, 4);
      const ids = filteredLines.slice(1).map((line) => line.split(',')[0]);
      assert.deepEqual(ids, ['conv-001', 'conv-002', 'conv-007']);
    });

    it('GET /api/export?format=json returns application/json with filtered sessions', async () => {
      const resBoth = await fetch(
        `${baseUrl}/api/export?format=json&model=gemini-2.5-pro&minTokens=50000`,
      );
      assert.equal(resBoth.status, 200);
      assert.match(resBoth.headers.get('content-type') || '', /application\/json/);
      const bothBody = await resBoth.json();
      assert.equal(bothBody.count, 2);
      assert.deepEqual(
        bothBody.sessions.map((s) => s.id),
        ['conv-003', 'conv-004'],
      );

      const resHeavy = await fetch(
        `${baseUrl}/api/export?format=json&model=gemini-2.5-pro&minTokens=100000`,
      );
      assert.equal(resHeavy.status, 200);
      const heavyBody = await resHeavy.json();
      assert.equal(heavyBody.count, 1);
      assert.deepEqual(
        heavyBody.sessions.map((s) => s.id),
        ['conv-004'],
      );
    });

    it('GET /api/export rejects unsupported format with 400 and escapes CSV commas/quotes', async () => {
      const badRes = await fetch(`${baseUrl}/api/export?format=xml`);
      assert.equal(badRes.status, 400);

      const csv = formatSessionsCsv([
        {
          id: 'id,"with,comma"',
          turns: 1,
          input_tokens: 10,
          cache_read_tokens: 0,
          output_tokens: 5,
          total_tokens: 15,
          cache_hit_ratio: 0,
          models: ['m1', 'm2'],
          duration_sec: 1,
          created_at: null,
          skipped_lines: 0,
        },
      ]);
      const lines = csv.split('\n');
      assert.equal(lines.length, 2);
      assert.match(lines[1], /^"id,""with,comma""",1,10,0,5,15,0,m1;m2,1,,0$/);
    });
  });
});
