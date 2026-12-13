#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSummary, evaluateAlerts, formatSummaryTable } from '../src/analytics.mjs';
import { startTelemetryServer } from '../src/server.mjs';
import { DEFAULT_STORE_PATH, TelemetryStore } from '../src/store.mjs';

/**
 * Parse CLI argv into { command, flags }.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const eqIndex = token.indexOf('=');
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex);
      const val = token.slice(eqIndex + 1);
      flags[key] = val;
    } else {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }

  return { command, flags };
}

function requireRoot(flags) {
  if (typeof flags.root !== 'string' || flags.root.trim().length === 0) {
    throw new Error('Missing required option: --root <brainRoot>');
  }
  return flags.root;
}

export async function runCli(argv = process.argv.slice(2)) {
  const { command, flags } = parseArgs(argv);

  if (!command || command === '--help' || command === '-h' || flags.help) {
    process.stdout.write(
      [
        'Usage:',
        '  node bin/cli.mjs scan --root <brainRoot> [--store <path>]',
        '  node bin/cli.mjs summary --root <brainRoot> [--store <path>] [--format json|table]',
        '  node bin/cli.mjs alerts --root <brainRoot> [--store <path>] [--max-tokens <n>]',
        '  node bin/cli.mjs serve --root <brainRoot> --port <n> [--store <path>]'
      ].join('\n') + '\n'
    );
    return 0;
  }

  const storePath = typeof flags.store === 'string' ? flags.store : DEFAULT_STORE_PATH;

  if (command === 'scan') {
    const root = requireRoot(flags);
    const store = new TelemetryStore({ root, storePath });
    const result = await store.scan();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (command === 'summary') {
    const root = requireRoot(flags);
    const format = typeof flags.format === 'string' ? flags.format.toLowerCase() : 'json';
    if (format !== 'json' && format !== 'table') {
      throw new Error(`Invalid --format "${format}". Expected "json" or "table".`);
    }
    const store = new TelemetryStore({ root, storePath });
    await store.scan();
    const summary = buildSummary(store.getSessions());
    if (format === 'table') {
      process.stdout.write(`${formatSummaryTable(summary)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    return 0;
  }

  if (command === 'alerts') {
    const root = requireRoot(flags);
    const maxTokens =
      flags['max-tokens'] !== undefined ? Number(flags['max-tokens']) : 150000;
    if (!Number.isFinite(maxTokens) || maxTokens < 0) {
      throw new Error(`Invalid --max-tokens value: ${flags['max-tokens']}`);
    }
    const store = new TelemetryStore({ root, storePath });
    await store.scan();
    const result = evaluateAlerts(store.getSessions(), { maxTokens });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (command === 'serve') {
    const root = requireRoot(flags);
    if (flags.port === undefined) {
      throw new Error('Missing required option: --port <n>');
    }
    const port = Number(flags.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`Invalid --port value: ${flags.port}`);
    }
    const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
    const maxTokens =
      flags['max-tokens'] !== undefined ? Number(flags['max-tokens']) : 150000;

    const instance = await startTelemetryServer({
      root,
      port,
      host,
      storePath,
      maxTokens
    });

    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        url: instance.url,
        host: instance.host,
        port: instance.port,
        sessions: instance.store.getSessions().length
      })}\n`
    );

    const shutdown = () => {
      instance.server.closeAllConnections?.();
      instance.server.close(() => process.exit(0));
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return 0;
  }

  throw new Error(`Unknown command: ${command}`);
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentFile = fileURLToPath(import.meta.url);
const isMain =
  process.platform === 'win32'
    ? entryFile.toLowerCase() === currentFile.toLowerCase()
    : entryFile === currentFile;

if (isMain) {
  runCli().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  });
}
