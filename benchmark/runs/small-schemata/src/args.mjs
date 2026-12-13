import { DEFAULT_RATES } from './cost.mjs';

const VALID_FORMATS = new Set(['json', 'table']);

function parseRateValue(flagName, rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue.trim() === '') {
    throw new Error(`Missing value for ${flagName}. Expected a non-negative number.`);
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid value for ${flagName}: "${rawValue}". Expected a non-negative number.`);
  }
  return num;
}

function readFlagValue(argv, index, flagName) {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`Missing value for ${flagName}.`);
  }
  return next;
}

/**
 * Parse CLI arguments for the transcript parser.
 * Usage:
 *   node bin/cli.mjs <path> [--format json|table] [--by-model] [--cost] [--rate-input N] [--rate-cache N] [--rate-output N]
 *   node bin/cli.mjs --dir <brainRoot> [--format json|table] [--by-model] [--cost] [--rate-input N] [--rate-cache N] [--rate-output N]
 *
 * @param {string[]} argv
 * @returns {{
 *   inputPath: string | null,
 *   dirPath: string | null,
 *   format: 'json' | 'table',
 *   byModel: boolean,
 *   cost: boolean,
 *   rates: { input: number, cache: number, output: number },
 * }}
 */
export function parseCliArgs(argv) {
  let inputPath = null;
  let dirPath = null;
  let format = 'table';
  let byModel = false;
  let cost = false;
  const rates = {
    input: DEFAULT_RATES.input,
    cache: DEFAULT_RATES.cache,
    output: DEFAULT_RATES.output,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === '--format') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --format. Expected "json" or "table".');
      }
      format = next;
      i += 1;
      continue;
    }

    if (token.startsWith('--format=')) {
      format = token.slice('--format='.length);
      continue;
    }

    if (token === '--by-model') {
      byModel = true;
      continue;
    }

    if (token === '--cost') {
      cost = true;
      continue;
    }

    if (token === '--dir') {
      dirPath = readFlagValue(argv, i, '--dir');
      i += 1;
      continue;
    }

    if (token.startsWith('--dir=')) {
      const val = token.slice('--dir='.length);
      if (!val) {
        throw new Error('Missing value for --dir.');
      }
      dirPath = val;
      continue;
    }

    if (token === '--rate-input') {
      rates.input = parseRateValue('--rate-input', readFlagValue(argv, i, '--rate-input'));
      i += 1;
      continue;
    }

    if (token.startsWith('--rate-input=')) {
      rates.input = parseRateValue('--rate-input', token.slice('--rate-input='.length));
      continue;
    }

    if (token === '--rate-cache') {
      rates.cache = parseRateValue('--rate-cache', readFlagValue(argv, i, '--rate-cache'));
      i += 1;
      continue;
    }

    if (token.startsWith('--rate-cache=')) {
      rates.cache = parseRateValue('--rate-cache', token.slice('--rate-cache='.length));
      continue;
    }

    if (token === '--rate-output') {
      rates.output = parseRateValue('--rate-output', readFlagValue(argv, i, '--rate-output'));
      i += 1;
      continue;
    }

    if (token.startsWith('--rate-output=')) {
      rates.output = parseRateValue('--rate-output', token.slice('--rate-output='.length));
      continue;
    }

    if (token.startsWith('--')) {
      throw new Error(`Unknown option: ${token}`);
    }

    if (inputPath !== null) {
      throw new Error(`Unexpected extra positional argument: ${token}`);
    }

    inputPath = token;
  }

  if (inputPath && dirPath) {
    throw new Error('Cannot specify both a positional <path> and --dir <brainRoot>.');
  }

  if (!inputPath && !dirPath) {
    throw new Error(
      'Missing required <path> or --dir <brainRoot> argument. Usage: node bin/cli.mjs (<path> | --dir <brainRoot>) [--format json|table] [--by-model] [--cost]',
    );
  }

  if (!VALID_FORMATS.has(format)) {
    throw new Error(`Invalid format "${format}". Expected "json" or "table".`);
  }

  return { inputPath, dirPath, format, byModel, cost, rates };
}
