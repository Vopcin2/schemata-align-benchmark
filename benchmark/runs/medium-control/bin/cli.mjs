#!/usr/bin/env node
import path from 'node:path';
import {
  DEFAULT_MAX_TOKENS,
  compareSessions,
  evaluateAlerts,
  formatSummaryTable,
  summarizeSessions,
} from '../src/analytics.mjs';
import { BudgetStore } from '../src/budgets.mjs';
import { startTelemetryServer } from '../src/server.mjs';
import { DEFAULT_STORE_PATH, TelemetryStore } from '../src/store.mjs';

export function parseCliArgs(argv) {
  const args = [...argv];
  const command = args.shift();
  const options = {};
  const positionals = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eqIndex = token.indexOf('=');
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex);
      const value = token.slice(eqIndex + 1);
      options[key] = value;
    } else {
      const key = token.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        options[key] = next;
        i += 1;
      } else {
        options[key] = true;
      }
    }
  }

  return { command, options, positionals };
}

function requireRoot(options) {
  if (typeof options.root !== 'string' || options.root.trim().length === 0) {
    throw new Error('Missing required flag: --root <brainRoot>');
  }
  return path.resolve(options.root);
}

function resolveStorePath(options) {
  if (typeof options.store === 'string' && options.store.trim().length > 0) {
    return path.resolve(options.store);
  }
  return DEFAULT_STORE_PATH;
}

function parseMaxTokens(options) {
  if (options['max-tokens'] === undefined) {
    return DEFAULT_MAX_TOKENS;
  }
  const value = Number(options['max-tokens']);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid --max-tokens value: ${options['max-tokens']}`);
  }
  return value;
}

function parsePort(options) {
  if (options.port === undefined) {
    throw new Error('Missing required flag: --port <n>');
  }
  const value = Number(options.port);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`Invalid --port value: ${options.port}`);
  }
  return value;
}

async function runCli(argv = process.argv.slice(2)) {
  const { command, options, positionals } = parseCliArgs(argv);

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(
      [
        'Usage:',
        '  node bin/cli.mjs scan --root <brainRoot> [--store <path>]',
        '  node bin/cli.mjs summary --root <brainRoot> [--store <path>] [--format json|table]',
        '  node bin/cli.mjs alerts --root <brainRoot> [--store <path>] [--max-tokens <n>]',
        '  node bin/cli.mjs compare <a> <b> --root <brainRoot> [--store <path>]',
        '  node bin/cli.mjs serve --root <brainRoot> --port <n> [--store <path>] [--max-tokens <n>]',
      ].join('\n') + '\n',
    );
    return;
  }

  const root = requireRoot(options);
  const storePath = resolveStorePath(options);

  if (command === 'scan') {
    const store = new TelemetryStore({ root, storePath });
    const result = await store.scan();
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  if (command === 'summary') {
    const format = options.format ?? 'json';
    if (format !== 'json' && format !== 'table') {
      throw new Error(`Invalid --format value: ${format}. Use json or table.`);
    }
    const store = new TelemetryStore({ root, storePath });
    await store.scan();
    const summary = summarizeSessions(store.getSessions());
    if (format === 'table') {
      process.stdout.write(`${formatSummaryTable(summary)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    }
    return;
  }

  if (command === 'alerts') {
    const explicitMaxTokens = options['max-tokens'] !== undefined;
    const maxTokens = parseMaxTokens(options);
    const store = new TelemetryStore({ root, storePath });
    await store.scan();
    const budgetStore = new BudgetStore({ storePath: store.storePath });
    const budgets = await budgetStore.get();
    const alerts = evaluateAlerts(store.getSessions(), {
      maxTokens,
      budgets,
      explicitMaxTokens,
    });
    process.stdout.write(`${JSON.stringify(alerts)}\n`);
    return;
  }

  if (command === 'compare') {
    const idA = positionals[0] ?? (typeof options.a === 'string' ? options.a : undefined);
    const idB = positionals[1] ?? (typeof options.b === 'string' ? options.b : undefined);
    if (!idA || !idB) {
      throw new Error('Missing required session ids: compare <a> <b> --root <brainRoot>');
    }
    const store = new TelemetryStore({ root, storePath });
    await store.scan();
    const sessionA = store.getSession(idA);
    const sessionB = store.getSession(idB);
    if (!sessionA || !sessionB) {
      const missing = [];
      if (!sessionA) missing.push(idA);
      if (!sessionB) missing.push(idB);
      throw new Error(`Session not found: ${missing.join(', ')}`);
    }
    const comparison = compareSessions(sessionA, sessionB);
    process.stdout.write(`${JSON.stringify(comparison)}\n`);
    return;
  }

  if (command === 'serve') {
    const port = parsePort(options);
    const maxTokens = parseMaxTokens(options);
    const running = await startTelemetryServer({
      root,
      storePath,
      port,
      host: '127.0.0.1',
      maxTokens,
    });

    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        url: running.url,
        port: running.port,
        sessions: running.store.getSessions().length,
      })}\n`,
    );

    const shutdown = async () => {
      try {
        await running.close();
      } finally {
        process.exit(0);
      }
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(import.meta.filename)) {
  runCli().catch((err) => {
    process.stderr.write(`${JSON.stringify({ ok: false, error: err?.message || String(err) })}\n`);
    process.exit(1);
  });
}
