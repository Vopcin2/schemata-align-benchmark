#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveTranscriptInput } from '../src/path-resolver.mjs';
import { parseTranscriptFile } from '../src/parser.mjs';
import { aggregateMetrics } from '../src/aggregator.mjs';
import { formatSummary } from '../src/formatter.mjs';

const VALID_FORMATS = new Set(['json', 'table']);

/**
 * Parses CLI arguments.
 *
 * @param {string[]} argv
 * @returns {{ inputPath: string, format: 'json' | 'table' }}
 */
export function parseCliArgs(argv) {
  let inputPath = null;
  let format = 'table';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--format') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --format. Expected "json" or "table".');
      }
      format = next;
      i += 1;
    } else if (arg.startsWith('--format=')) {
      format = arg.slice('--format='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (inputPath === null) {
      inputPath = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  if (!inputPath) {
    throw new Error('Usage: node bin/cli.mjs <path-to-transcript-or-conv-dir> [--format json|table]');
  }

  if (!VALID_FORMATS.has(format)) {
    throw new Error(`Invalid format "${format}". Expected "json" or "table".`);
  }

  return { inputPath, format };
}

/**
 * Runs the CLI pipeline and returns an exit code (0 on success, 1 on error).
 *
 * @param {string[]} argv
 * @param {{ stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream }} [io]
 * @returns {Promise<number>}
 */
export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  try {
    const { inputPath, format } = parseCliArgs(argv);
    const { id, filePath } = await resolveTranscriptInput(inputPath);
    const { records, skippedLines } = await parseTranscriptFile(filePath);
    const summary = aggregateMetrics({ id, records, skippedLines });
    const output = formatSummary(summary, format);
    stdout.write(`${output}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stderr.write(`Error: ${message}\n`);
    return 1;
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
