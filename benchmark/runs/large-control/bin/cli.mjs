#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_PORT, DEFAULT_ROOT_DIR, parseCliArgs } from '../src/config.mjs';
import { createTelemetryServer } from '../src/server.mjs';
import { TelemetryService } from '../src/service.mjs';

function printHelp() {
  console.log(`Antigravity Token & Session Telemetry Studio

Usage:
  node bin/cli.mjs <command> [options]

Commands:
  serve           Start the Telemetry Studio HTTP/SSE workbench (default port ${DEFAULT_PORT})
  scan            Incrementally scan transcripts and update the JSON index store
  summary         Print token, cost, cache-rate, model, and daily analytics rollups
  alerts          Evaluate persisted budgets and list active threshold alerts
  compare-groups  Compare session groups from a JSON spec and emit a Markdown report

Options:
  --port <n>       HTTP port for serve (default: ${DEFAULT_PORT})
  --host <host>    Bind address for serve (default: 127.0.0.1)
  --root <dir>     Transcript root dir (env: ANTIGRAVITY_BRAIN_DIR or ${DEFAULT_ROOT_DIR})
  --store <path>   Path to JSON index and budget store file
  --spec <file>    Path to JSON group spec file for compare-groups
  --out <file>     Optional output path for compare-groups Markdown report
  --json           Emit machine-readable JSON for scan, summary, alerts, or compare-groups
  -h, --help       Show this help text
`);
}

function formatNumber(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function formatUsd(n) {
  return `$${(Number(n) || 0).toFixed(4)}`;
}

function formatPercent(rate) {
  return `${((Number(rate) || 0) * 100).toFixed(1)}%`;
}

export async function runCli(argv = process.argv.slice(2)) {
  const options = parseCliArgs(argv);
  if (options.help) {
    printHelp();
    return 0;
  }

  const service = new TelemetryService({
    rootDir: options.root,
    storePath: options.store,
  });

  switch (options.command) {
    case 'scan': {
      const syncResult = await service.init();
      if (options.json) {
        console.log(JSON.stringify({ ok: true, ...syncResult, storePath: options.store }, null, 2));
      } else {
        console.log(
          `Indexed ${syncResult.total} sessions (updated: ${syncResult.updated}, cached: ${syncResult.cached}, removed: ${syncResult.removed})`,
        );
        console.log(`Store: ${options.store}`);
      }
      service.close();
      return 0;
    }

    case 'summary': {
      await service.init();
      const analytics = service.getAnalytics();
      if (options.json) {
        console.log(JSON.stringify(analytics, null, 2));
      } else {
        const { totals, by_model: byModel, by_day: byDay } = analytics;
        console.log('=== Antigravity Telemetry Summary ===');
        console.log(`Sessions:       ${totals.sessions} (${totals.activeSessions} active)`);
        console.log(`Turns / Steps:  ${totals.turns} turns / ${totals.steps} steps`);
        console.log(`Total Tokens:   ${formatNumber(totals.totalTokens)} (in: ${formatNumber(totals.inputTokens)}, cache: ${formatNumber(totals.cacheReadTokens)}, out: ${formatNumber(totals.outputTokens)})`);
        console.log(`Cache Hit Rate: ${formatPercent(totals.cacheHitRate)} (saved ${formatUsd(totals.cacheSavingsUsd)})`);
        console.log(`Estimated Cost: ${formatUsd(totals.costUsd)}`);
        console.log('');
        console.log('By Model:');
        for (const row of byModel) {
          console.log(
            `  - ${row.model}: ${formatNumber(row.totalTokens)} tokens | ${formatUsd(row.costUsd)} | cache ${formatPercent(row.cacheHitRate)} | ${row.turns} turns`,
          );
        }
        console.log('');
        console.log('By Day:');
        for (const row of byDay) {
          console.log(
            `  - ${row.day}: ${formatNumber(row.totalTokens)} tokens | ${formatUsd(row.costUsd)} | ${row.sessions} sessions`,
          );
        }
      }
      service.close();
      return 0;
    }

    case 'alerts': {
      await service.init();
      const alerts = service.getAlerts();
      if (options.json) {
        console.log(JSON.stringify({ alerts }, null, 2));
      } else if (alerts.length === 0) {
        console.log('No active budget alerts.');
      } else {
        console.log(`Active Budget Alerts (${alerts.length}):`);
        for (const alert of alerts) {
          console.log(`  [${alert.severity.toUpperCase()}] ${alert.message}`);
        }
      }
      service.close();
      return 0;
    }

    case 'compare-groups': {
      if (!options.spec) {
        throw new Error('Missing required --spec <file.json> option for compare-groups.');
      }
      const rawSpec = await fs.readFile(options.spec, 'utf8');
      let parsedSpec;
      try {
        parsedSpec = JSON.parse(rawSpec);
      } catch {
        throw new Error(`Malformed JSON in spec file: ${options.spec}`);
      }

      await service.init();
      const { comparison, markdown } = service.exportGroupComparisonMarkdown(parsedSpec?.groups);

      if (options.out) {
        await fs.mkdir(path.dirname(options.out), { recursive: true });
        await fs.writeFile(options.out, markdown, 'utf8');
      }

      if (options.json) {
        console.log(JSON.stringify(comparison, null, 2));
      } else {
        console.log(markdown);
      }
      service.close();
      return 0;
    }

    case 'serve': {
      const syncResult = await service.init();
      const server = createTelemetryServer(service);

      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port, options.host, resolve);
      });

      const address = server.address();
      const boundPort = typeof address === 'object' && address ? address.port : options.port;
      console.log(`Antigravity Telemetry Studio listening at http://${options.host}:${boundPort}`);
      console.log(`Root:  ${options.root}`);
      console.log(`Store: ${options.store}`);
      console.log(`Indexed ${syncResult.total} sessions (${syncResult.updated} updated, ${syncResult.cached} cached)`);

      const shutdown = () => {
        server.closeAllConnections();
        server.close(() => {
          process.exit(0);
        });
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
      return 0;
    }

    default: {
      throw new Error(
        `Unknown command: "${options.command}". Use serve, scan, summary, alerts, or compare-groups.`,
      );
    }
  }
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
