#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/config.mjs';
import { TelemetryStore } from '../src/store.mjs';
import { computeAnalytics } from '../src/analytics.mjs';
import { evaluateAlerts } from '../src/alerts.mjs';
import { startTelemetryServer } from '../src/server.mjs';

const HELP_TEXT = `Antigravity Token & Session Telemetry Studio

Usage:
  node bin/cli.mjs <command> [options]

Commands:
  serve     Start local HTTP + SSE dashboard server (default port: 3840)
  scan      Incrementally index transcript files and persist store
  summary   Print token, cache, cost, and model analytics summary
  alerts    Evaluate configured budgets and print active alerts

Options:
  --port, -p <n>      HTTP port for serve (default: 3840)
  --host <addr>       Bind host for serve (default: 127.0.0.1)
  --root, -r <dir>    Brain transcripts root (default: ANTIGRAVITY_BRAIN_DIR or C:\\Users\\conno\\.gemini\\antigravity\\brain)
  --store, -s <path>  Path to JSON index & budget store file
  --json              Emit machine-readable JSON output
  --help, -h          Show this help text
`;

function formatNumber(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function formatPct(rate) {
  return `${((Number(rate) || 0) * 100).toFixed(1)}%`;
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const opts = parseCliArgs(argv);

  if (opts.help || opts.command === 'help') {
    io.stdout.write(HELP_TEXT);
    return { code: 0 };
  }

  if (opts.command === 'scan') {
    const store = new TelemetryStore({ rootDir: opts.root, storePath: opts.store });
    const result = await store.reindex();
    if (opts.json) {
      io.stdout.write(`${JSON.stringify({ ok: true, ...result, store: opts.store, root: opts.root }, null, 2)}\n`);
    } else {
      io.stdout.write(
        `Scanned ${result.indexed} sessions (parsed: ${result.parsed}, cached: ${result.cached}, removed: ${result.removed})\n` +
        `Store: ${opts.store}\n`
      );
    }
    return { code: 0, result };
  }

  if (opts.command === 'summary') {
    const store = new TelemetryStore({ rootDir: opts.root, storePath: opts.store });
    await store.reindex();
    const analytics = computeAnalytics(store.getSessions());
    if (opts.json) {
      io.stdout.write(`${JSON.stringify(analytics, null, 2)}\n`);
    } else {
      const t = analytics.totals;
      const lines = [
        `Telemetry Summary (${opts.root})`,
        `  Sessions:       ${t.sessions} (${t.non_empty_sessions} active, ${t.turns} turns, ${t.tool_calls} tool calls)`,
        `  Total Tokens:   ${formatNumber(t.total_tokens)} (input: ${formatNumber(t.input_tokens)}, cache: ${formatNumber(t.cache_read_tokens)}, output: ${formatNumber(t.output_tokens)})`,
        `  Cache Hit Rate: ${formatPct(t.cache_hit_rate)}`,
        `  Estimated Cost: $${t.estimated_cost_usd.toFixed(4)}`,
        `  Corrupted JSON: ${t.corrupted_lines}`,
        `  Models:`
      ];
      for (const m of analytics.by_model) {
        lines.push(
          `    - ${m.model}: ${formatNumber(m.total_tokens)} tokens, ${formatPct(m.cache_hit_rate)} cache, $${m.estimated_cost_usd.toFixed(4)} (${m.sessions} sessions)`
        );
      }
      io.stdout.write(`${lines.join('\n')}\n`);
    }
    return { code: 0, analytics };
  }

  if (opts.command === 'alerts') {
    const store = new TelemetryStore({ rootDir: opts.root, storePath: opts.store });
    await store.reindex();
    const analytics = computeAnalytics(store.getSessions());
    const budgets = store.getBudgets();
    const alerts = evaluateAlerts(analytics, budgets);
    if (opts.json) {
      io.stdout.write(`${JSON.stringify({ budgets, alerts }, null, 2)}\n`);
    } else if (alerts.length === 0) {
      io.stdout.write('No active budget alerts.\n');
    } else {
      const lines = [`Active Budget Alerts (${alerts.length}):`];
      for (const a of alerts) {
        lines.push(`  [${a.severity.toUpperCase()}] ${a.message}`);
      }
      io.stdout.write(`${lines.join('\n')}\n`);
    }
    return { code: 0, alerts, budgets };
  }

  if (opts.command === 'serve') {
    const started = await startTelemetryServer({
      host: opts.host,
      port: opts.port,
      rootDir: opts.root,
      storePath: opts.store
    });
    io.stdout.write(
      `Antigravity Telemetry Studio listening on ${started.url}\n` +
      `Root:  ${opts.root}\n` +
      `Store: ${opts.store}\n` +
      `Indexed sessions: ${started.store.getSessions().length}\n`
    );

    const shutdown = () => {
      started.hub.closeAll();
      started.server.closeAllConnections?.();
      started.server.close(() => {
        process.exit(0);
      });
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return { code: 0, started };
  }

  throw new Error(`Unknown command: ${opts.command}. Run with --help for usage.`);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const entryHref = pathToFileURL(path.resolve(process.argv[1])).href;
  return process.platform === 'win32'
    ? import.meta.url.toLowerCase() === entryHref.toLowerCase()
    : import.meta.url === entryHref;
})();
if (isMain) {
  runCli().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  });
}
