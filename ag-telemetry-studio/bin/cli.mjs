#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  resolveBudgetsPath,
  resolveRootDir,
  resolveStorePath,
} from '../src/config/defaults.mjs';
import { computeAnalytics } from '../src/core/analytics.mjs';
import { evaluateAlerts, loadBudgets } from '../src/core/budgets.mjs';
import { compareSessionGroups } from '../src/core/compare.mjs';
import { exportComparisonMarkdown } from '../src/core/exporter.mjs';
import { TelemetryStore } from '../src/core/store.mjs';
import { createTelemetryServer } from '../src/server/httpServer.mjs';

export function parseCliArgs(argv) {
  const args = Array.from(argv || []);
  const positionals = [];
  const flags = {};

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const value = token.slice(eqIdx + 1);
        flags[key] = value;
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }

  return {
    command: positionals[0] || 'help',
    positionals,
    flags,
  };
}

function printUsage() {
  console.log(`Antigravity Token & Session Telemetry Studio

Usage:
  telemetry-studio serve [--port <n>] [--host <addr>] [--root <dir>] [--store <path>] [--budgets <path>]
  telemetry-studio scan [--root <dir>] [--store <path>] [--json]
  telemetry-studio summary [--root <dir>] [--store <path>] [--json]
  telemetry-studio alerts [--root <dir>] [--store <path>] [--budgets <path>] [--json]
  telemetry-studio compare-groups --spec <file.json> [--root <dir>] [--store <path>] [--out <report.md>] [--json]

Defaults:
  --port    ${DEFAULT_PORT}
  --root    $ANTIGRAVITY_BRAIN_DIR or C:\\Users\\conno\\.gemini\\antigravity\\brain
`);
}

export async function runCli(argv = process.argv.slice(2)) {
  const { command, flags } = parseCliArgs(argv);

  if (command === 'help' || command === '--help' || flags.help) {
    printUsage();
    return 0;
  }

  const rootDir = resolveRootDir(flags.root);
  const storePath = resolveStorePath(flags.store);
  const budgetsPath = resolveBudgetsPath(flags.budgets, storePath);

  if (command === 'scan') {
    const store = new TelemetryStore({ rootDir, storePath });
    const result = await store.sync();
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, rootDir, storePath, ...result }, null, 2));
    } else {
      console.log(
        `Scanned ${rootDir}: indexed=${result.indexed} parsed=${result.parsed} cached=${result.cached} removed=${result.removed}`
      );
    }
    return 0;
  }

  if (command === 'summary') {
    const store = new TelemetryStore({ rootDir, storePath });
    await store.sync();
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());
    if (flags.json) {
      console.log(JSON.stringify(analytics, null, 2));
    } else {
      const t = analytics.totals;
      console.log(`Telemetry Summary (${rootDir})`);
      console.log(`  Sessions:         ${t.sessions}`);
      console.log(`  Turns / Steps:    ${t.turns} / ${t.steps}`);
      console.log(`  Input Tokens:     ${t.inputTokens.toLocaleString('en-US')}`);
      console.log(`  Cache Read:       ${t.cacheReadTokens.toLocaleString('en-US')} (${(t.cacheHitRate * 100).toFixed(1)}%)`);
      console.log(`  Output Tokens:    ${t.outputTokens.toLocaleString('en-US')}`);
      console.log(`  Total Tokens:     ${t.totalTokens.toLocaleString('en-US')}`);
      console.log(`  Estimated Cost:   $${t.totalCostUsd.toFixed(4)} (saved $${t.cacheSavingsUsd.toFixed(4)})`);
      if (analytics.by_model.length > 0) {
        console.log('  By Model:');
        for (const m of analytics.by_model) {
          console.log(
            `    - ${m.model}: ${m.totalTokens.toLocaleString('en-US')} tokens | $${m.totalCostUsd.toFixed(4)} | cache ${(m.cacheHitRate * 100).toFixed(1)}%`
          );
        }
      }
    }
    return 0;
  }

  if (command === 'alerts') {
    const store = new TelemetryStore({ rootDir, storePath });
    await store.sync();
    const analytics = computeAnalytics(store.getAllSessionsWithSteps());
    const budgets = await loadBudgets(budgetsPath);
    const alerts = evaluateAlerts(analytics, budgets);
    if (flags.json) {
      console.log(JSON.stringify({ budgets, alerts }, null, 2));
    } else if (alerts.length === 0) {
      console.log('No active budget alerts.');
    } else {
      console.log(`Active Budget Alerts (${alerts.length}):`);
      for (const a of alerts) {
        console.log(`  [${a.severity.toUpperCase()}] ${a.message}`);
      }
    }
    return 0;
  }

  if (command === 'compare-groups') {
    if (typeof flags.spec !== 'string' || !flags.spec.trim()) {
      console.error('Missing required flag: --spec <file.json>');
      return 1;
    }

    const specPath = path.resolve(flags.spec.trim());
    let specData;
    try {
      const rawSpec = await fs.readFile(specPath, 'utf8');
      specData = JSON.parse(rawSpec);
    } catch (err) {
      console.error(`Failed to read comparison spec ${specPath}: ${err?.message || err}`);
      return 1;
    }

    const store = new TelemetryStore({ rootDir, storePath });
    await store.sync();

    let comparison;
    try {
      comparison = compareSessionGroups(store.getAllSessionsWithSteps(), specData?.groups);
    } catch (err) {
      console.error(err?.message || 'Invalid comparison spec');
      return 1;
    }

    const markdown = exportComparisonMarkdown(comparison);

    if (typeof flags.out === 'string' && flags.out.trim()) {
      const outPath = path.resolve(flags.out.trim());
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, markdown, 'utf8');
    }

    if (flags.json) {
      console.log(JSON.stringify(comparison, null, 2));
    } else {
      console.log(markdown);
    }
    return 0;
  }

  if (command === 'serve') {
    const port = flags.port !== undefined ? Number(flags.port) : DEFAULT_PORT;
    const host = typeof flags.host === 'string' && flags.host.trim() ? flags.host.trim() : DEFAULT_HOST;
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      console.error(`Invalid port: ${flags.port}`);
      return 1;
    }

    const app = await createTelemetryServer({ rootDir, storePath, budgetsPath });
    const bound = await app.listen(port, host);
    console.log(
      `Antigravity Telemetry Studio listening on ${bound.url} (sessions=${app.store.getSessionCount()}, root=${rootDir})`
    );

    const shutdown = async () => {
      await app.close();
      process.exit(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return 0;
  }

  console.error(`Unknown command: ${command}`);
  printUsage();
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exit(code);
    })
    .catch((err) => {
      console.error(err?.stack || err?.message || String(err));
      process.exit(1);
    });
}
