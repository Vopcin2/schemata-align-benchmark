import path from 'node:path';

export const DEFAULT_BRAIN_ROOT = 'C:\\Users\\conno\\.gemini\\antigravity\\brain';
export const DEFAULT_PORT = 3840;
export const DEFAULT_HOST = '127.0.0.1';

export function resolveDefaultRoot(env = process.env) {
  const fromEnv = env?.ANTIGRAVITY_BRAIN_DIR;
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return DEFAULT_BRAIN_ROOT;
}

export function resolveDefaultStore(cwd = process.cwd()) {
  return path.join(cwd, '.telemetry-studio', 'index.json');
}

export function parseCliArgs(argv, env = process.env, cwd = process.cwd()) {
  const args = Array.isArray(argv) ? [...argv] : [];
  let command = 'serve';

  if (args.length > 0 && !args[0].startsWith('-')) {
    command = args.shift();
  }

  const options = {
    command,
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    root: resolveDefaultRoot(env),
    store: resolveDefaultStore(cwd),
    json: false,
    help: false
  };

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--help' || token === '-h') {
      options.help = true;
    } else if (token === '--json') {
      options.json = true;
    } else if (token === '--port' || token === '-p') {
      const next = args[++i];
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Invalid --port value: ${next}`);
      }
      options.port = parsed;
    } else if (token.startsWith('--port=')) {
      const val = token.slice('--port='.length);
      const parsed = Number(val);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Invalid --port value: ${val}`);
      }
      options.port = parsed;
    } else if (token === '--host') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --host');
      options.host = next;
    } else if (token.startsWith('--host=')) {
      options.host = token.slice('--host='.length);
    } else if (token === '--root' || token === '-r') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --root');
      options.root = path.resolve(next);
    } else if (token.startsWith('--root=')) {
      options.root = path.resolve(token.slice('--root='.length));
    } else if (token === '--store' || token === '-s') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --store');
      options.store = path.resolve(next);
    } else if (token.startsWith('--store=')) {
      options.store = path.resolve(token.slice('--store='.length));
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return options;
}
