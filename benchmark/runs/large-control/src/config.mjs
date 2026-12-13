import path from 'node:path';

export const DEFAULT_ROOT_DIR = 'C:\\Users\\conno\\.gemini\\antigravity\\brain';
export const DEFAULT_PORT = 3840;
export const DEFAULT_HOST = '127.0.0.1';

export function resolveDefaultRoot(env = process.env) {
  const fromEnv = env.ANTIGRAVITY_BRAIN_DIR;
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return DEFAULT_ROOT_DIR;
}

export function resolveDefaultStore(env = process.env, cwd = process.cwd()) {
  const fromEnv = env.ANTIGRAVITY_TELEMETRY_STORE;
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
    return path.resolve(fromEnv.trim());
  }
  return path.resolve(cwd, '.telemetry-store.json');
}

export function parseCliArgs(argv, env = process.env, cwd = process.cwd()) {
  const options = {
    command: 'serve',
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    root: resolveDefaultRoot(env),
    store: resolveDefaultStore(env, cwd),
    spec: null,
    out: null,
    json: false,
    help: false,
  };

  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg.includes('=') ? arg.slice('--port='.length) : argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Invalid --port value: ${raw}`);
      }
      options.port = parsed;
      continue;
    }
    if (arg === '--host' || arg.startsWith('--host=')) {
      const raw = arg.includes('=') ? arg.slice('--host='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --host');
      options.host = raw;
      continue;
    }
    if (arg === '--root' || arg.startsWith('--root=')) {
      const raw = arg.includes('=') ? arg.slice('--root='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --root');
      options.root = path.resolve(raw);
      continue;
    }
    if (arg === '--store' || arg.startsWith('--store=')) {
      const raw = arg.includes('=') ? arg.slice('--store='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --store');
      options.store = path.resolve(raw);
      continue;
    }
    if (arg === '--spec' || arg.startsWith('--spec=')) {
      const raw = arg.includes('=') ? arg.slice('--spec='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --spec');
      options.spec = path.resolve(cwd, raw);
      continue;
    }
    if (arg === '--out' || arg.startsWith('--out=')) {
      const raw = arg.includes('=') ? arg.slice('--out='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --out');
      options.out = path.resolve(cwd, raw);
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    positionals.push(arg);
  }

  if (positionals.length > 0) {
    options.command = positionals[0];
  }

  return options;
}
