#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgs } from '../src/args.mjs';
import { resolveTranscriptInput, scanBrainDirectory } from '../src/resolve.mjs';
import { parseTranscriptFile } from '../src/parser.mjs';
import { aggregateTranscript, aggregateDirectory } from '../src/metrics.mjs';
import { formatOutput } from '../src/formatter.mjs';

/**
 * Execute the CLI pipeline with injectable stdio streams.
 *
 * @param {string[]} argv
 * @param {{ stdout: { write: (s: string) => void }, stderr: { write: (s: string) => void } }} [io]
 * @returns {number} Exit code (0 on success, 1 on error)
 */
export function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  try {
    const { inputPath, dirPath, format, byModel, cost, rates } = parseCliArgs(argv);
    const aggOptions = { byModel, cost, rates };

    let result;
    if (dirPath) {
      const conversations = scanBrainDirectory(dirPath);
      const summaries = conversations.map(({ id, filePath }) => {
        const { turns, skipped_lines } = parseTranscriptFile(filePath);
        return aggregateTranscript({ id, turns, skipped_lines }, aggOptions);
      });
      result = aggregateDirectory(summaries, aggOptions);
    } else {
      const { id, filePath } = resolveTranscriptInput(inputPath);
      const { turns, skipped_lines } = parseTranscriptFile(filePath);
      result = aggregateTranscript({ id, turns, skipped_lines }, aggOptions);
    }

    const output = formatOutput(result, format);
    io.stdout.write(`${output}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr.write(`Error: ${message}\n`);
    return 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = runCli(process.argv.slice(2));
}
