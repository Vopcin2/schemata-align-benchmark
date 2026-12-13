#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import {
  buildSummary,
  compareSessions,
  computeAlerts,
  DEFAULT_MAX_TOKENS,
  formatSummaryTable,
} from '../src/analytics.mjs';
import { BudgetStore } from '../src/budgets.mjs';
import { startServer } from '../src/server.mjs';
import { DEFAULT_STORE_PATH, TelemetryStore } from '../src/store.mjs';

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eqIndex = token.indexOf('=');
      if (eqIndex !== -1) {
        const key = token.slice(2, eqIndex);
        const value = token.slice(eqIndex + 1);
        flags[key] = value;
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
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

  return { command: positionals[0] || null, positionals, flags };
}

function requireRoot(flags) {
  if (!flags.root || typeof flags.root !== 'string') {
    throw new Error('Missing required option: --root <brainRoot>');
  }
  return flags.root;
}

export async function runCli(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const { command, positionals, flags } = parseArgs(argv);

  if (!command || command === 'help' || flags.help) {
    const usage = [
      'Usage:',
      '  node bin/cli.mjs scan --root <brainRoot> [--store <path>]',
      '  node bin/cli.mjs summary --root <brainRoot> [--store <path>] [--format json|table]',
      '  node bin/cli.mjs alerts --root <brainRoot> [--store <path>] [--max-tokens <n>]',
      '  node bin/cli.mjs compare <a> <b> --root <brainRoot> [--store <path>]',
      '  node bin/cli.mjs serve --root <brainRoot> --port <n> [--store <path>] [--max-tokens <n>]',
    ].join('\n');
    stdout.write(`${usage}\n`);
    return 0;
  }

  const rootDir = requireRoot(flags);
  const storePath = typeof flags.store === 'string' ? flags.store : DEFAULT_STORE_PATH;
  const store = new TelemetryStore({ rootDir, storePath });
  const budgetStore = new BudgetStore({ storePath });

  if (command === 'scan') {
    const result = await store.scan({ force: Boolean(flags.force) });
    stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (command === 'summary') {
    await store.scan();
    const summary = buildSummary(store.getSessions());
    const format = typeof flags.format === 'string' ? flags.format.toLowerCase() : 'json';

    if (format === 'table') {
      stdout.write(`${formatSummaryTable(summary)}\n`);
      return 0;
    }
    if (format === 'json') {
      stdout.write(`${JSON.stringify(summary)}\n`);
      return 0;
    }

    stderr.write(`Unsupported format "${format}". Use "json" or "table".\n`);
    return 1;
  }

  if (command === 'alerts') {
    await store.scan();
    const rawMax = flags['max-tokens'] ?? flags.maxTokens;
    let maxTokens;
    if (rawMax !== undefined) {
      maxTokens = Number(rawMax);
      if (!Number.isFinite(maxTokens)) {
        throw new Error(`Invalid --max-tokens value: ${rawMax}`);
      }
    }
    const budgets = await budgetStore.get();
    const alertsPayload = computeAlerts(store.getSessions(), {
      maxTokens,
      defaultMaxTokens: DEFAULT_MAX_TOKENS,
      budgets,
    });
    stdout.write(`${JSON.stringify(alertsPayload)}\n`);
    return 0;
  }

  if (command === 'compare') {
    const aId = positionals[1];
    const bId = positionals[2];
    if (!aId || !bId) {
      stderr.write('Usage: node bin/cli.mjs compare <a> <b> --root <brainRoot> [--store <path>]\n');
      return 1;
    }

    await store.scan();
    const sessionA = store.getSessionById(aId);
    const sessionB = store.getSessionById(bId);
    if (!sessionA || !sessionB) {
      const missing = [];
      if (!sessionA) missing.push(aId);
      if (!sessionB) missing.push(bId);
      stderr.write(`Session not found: ${missing.join(', ')}\n`);
      return 1;
    }

    const comparison = compareSessions(sessionA, sessionB);
    stdout.write(`${JSON.stringify(comparison)}\n`);
    return 0;
  }

  if (command === 'serve') {
    if (flags.port === undefined) {
      throw new Error('Missing required option: --port <n>');
    }
    const port = Number(flags.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`Invalid --port value: ${flags.port}`);
    }
    const rawMax = flags['max-tokens'] ?? flags.maxTokens;
    const defaultMaxTokens = rawMax !== undefined ? Number(rawMax) : DEFAULT_MAX_TOKENS;
    if (!Number.isFinite(defaultMaxTokens)) {
      throw new Error(`Invalid --max-tokens value: ${rawMax}`);
    }

    await store.scan();
    const started = await startServer({
      store,
      budgetStore,
      port,
      host: '127.0.0.1',
      defaultMaxTokens,
    });

    stdout.write(
      `${JSON.stringify({
        ok: true,
        url: started.url,
        host: started.host,
        port: started.port,
        sessions: store.getSessionCount(),
      })}\n`,
    );

    const shutdown = () => {
      started.server.closeAllConnections();
      started.server.close(() => {
        process.exit(0);
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return null;
  }

  stderr.write(`Unknown command: "${command}"\n`);
  return 1;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (typeof code === 'number' && code !== 0) {
        process.exitCode = code;
      }
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
