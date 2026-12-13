import {
  DEFAULT_RATES,
  summarizeDirectory,
  summarizeTranscript,
} from './aggregator.mjs';
import { formatSummary } from './formatter.mjs';
import { parseTranscriptFile } from './parser.mjs';
import { resolveBrainDirectory, resolveTranscriptTarget } from './resolver.mjs';

const VALID_FORMATS = new Set(['json', 'table']);

export const USAGE =
  'Usage: node bin/cli.mjs (<path-to-transcript-or-conv-dir> | --dir <brainRoot>) [--format json|table] [--by-model] [--cost] [--rate-input <usd>] [--rate-cache <usd>] [--rate-output <usd>]';

/**
 * Parse a non-negative finite number for a USD-per-1M-token rate flag.
 *
 * @param {string} flagName
 * @param {string | undefined} rawValue
 * @returns {number}
 */
function parseRateValue(flagName, rawValue) {
  if (rawValue === undefined || rawValue.trim() === '') {
    throw new Error(`Missing value for ${flagName}. Expected a non-negative number.`);
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(
      `Invalid value "${rawValue}" for ${flagName}. Expected a non-negative finite number.`,
    );
  }
  return parsed;
}

/**
 * Parse CLI arguments into target path or brain directory, output format,
 * v2 analysis options, and help flag.
 *
 * @param {string[]} argv
 * @returns {{
 *   targetPath: string | null,
 *   dirPath: string | null,
 *   format: 'json' | 'table',
 *   byModel: boolean,
 *   cost: boolean,
 *   rates: { input: number, cache: number, output: number },
 *   help: boolean
 * }}
 */
export function parseCliArgs(argv) {
  let targetPath = null;
  let dirPath = null;
  let format = 'table';
  let byModel = false;
  let cost = false;
  let rateInput = DEFAULT_RATES.input;
  let rateCache = DEFAULT_RATES.cache;
  let rateOutput = DEFAULT_RATES.output;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '-h' || arg === '--help') {
      help = true;
      continue;
    }

    if (arg === '--format') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --format. Expected "json" or "table".');
      }
      format = next;
      i += 1;
      continue;
    }

    if (arg.startsWith('--format=')) {
      format = arg.slice('--format='.length);
      continue;
    }

    if (arg === '--by-model') {
      byModel = true;
      continue;
    }

    if (arg === '--cost') {
      cost = true;
      continue;
    }

    if (arg === '--rate-input') {
      rateInput = parseRateValue('--rate-input', argv[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--rate-input=')) {
      rateInput = parseRateValue('--rate-input', arg.slice('--rate-input='.length));
      continue;
    }

    if (arg === '--rate-cache') {
      rateCache = parseRateValue('--rate-cache', argv[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--rate-cache=')) {
      rateCache = parseRateValue('--rate-cache', arg.slice('--rate-cache='.length));
      continue;
    }

    if (arg === '--rate-output') {
      rateOutput = parseRateValue('--rate-output', argv[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--rate-output=')) {
      rateOutput = parseRateValue('--rate-output', arg.slice('--rate-output='.length));
      continue;
    }

    if (arg === '--dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --dir. Expected a directory path.');
      }
      dirPath = next;
      i += 1;
      continue;
    }

    if (arg.startsWith('--dir=')) {
      const value = arg.slice('--dir='.length);
      if (!value) {
        throw new Error('Missing value for --dir. Expected a directory path.');
      }
      dirPath = value;
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }

    if (targetPath !== null) {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }

    targetPath = arg;
  }

  const rates = { input: rateInput, cache: rateCache, output: rateOutput };

  if (help) {
    return { targetPath, dirPath, format, byModel, cost, rates, help: true };
  }

  if (!VALID_FORMATS.has(format)) {
    throw new Error(`Invalid format "${format}". Expected "json" or "table".`);
  }

  if (dirPath && targetPath) {
    throw new Error('Cannot specify both --dir and a positional path argument.');
  }

  if (!dirPath && !targetPath) {
    throw new Error(`Missing required path argument.\n${USAGE}`);
  }

  return { targetPath, dirPath, format, byModel, cost, rates, help: false };
}

/**
 * Execute the transcript parser CLI pipeline.
 *
 * @param {string[]} argv
 * @param {{ stdout?: { write: (s: string) => void }, stderr?: { write: (s: string) => void } }} [io]
 * @returns {Promise<number>} exit code (0 on success, 1 on error)
 */
export async function runCli(argv, io = process) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  try {
    const { targetPath, dirPath, format, byModel, cost, rates, help } =
      parseCliArgs(argv);

    if (help) {
      stdout.write(`${USAGE}\n`);
      return 0;
    }

    const options = { byModel, cost, rates };

    if (dirPath) {
      const targets = await resolveBrainDirectory(dirPath);
      const sessionSummaries = await Promise.all(
        targets.map(async ({ transcriptPath, id }) => {
          const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);
          return summarizeTranscript({ id, turns, skippedLines }, options);
        }),
      );
      const report = summarizeDirectory(sessionSummaries, options);
      const output = formatSummary(report, format);

      stdout.write(`${output}\n`);
      return 0;
    }

    const { transcriptPath, id } = await resolveTranscriptTarget(targetPath);
    const { turns, skippedLines } = await parseTranscriptFile(transcriptPath);
    const summary = summarizeTranscript({ id, turns, skippedLines }, options);
    const output = formatSummary(summary, format);

    stdout.write(`${output}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stderr.write(`Error: ${message}\n`);
    return 1;
  }
}
