import path from 'node:path';

export const DEFAULT_BRAIN_DIR = 'C:\\Users\\conno\\.gemini\\antigravity\\brain';
export const DEFAULT_PORT = 3840;
export const DEFAULT_HOST = '127.0.0.1';

/**
 * Resolve the brain root directory from CLI argument, env var, or Windows default.
 */
export function resolveRootDir(cliRoot) {
  if (cliRoot && String(cliRoot).trim()) {
    return path.resolve(String(cliRoot).trim());
  }
  if (process.env.ANTIGRAVITY_BRAIN_DIR && process.env.ANTIGRAVITY_BRAIN_DIR.trim()) {
    return path.resolve(process.env.ANTIGRAVITY_BRAIN_DIR.trim());
  }
  return DEFAULT_BRAIN_DIR;
}

/**
 * Resolve the JSON index store path. Defaults to cwd so read-only fixture dirs are untouched.
 */
export function resolveStorePath(cliStore) {
  if (cliStore && String(cliStore).trim()) {
    return path.resolve(String(cliStore).trim());
  }
  return path.resolve(process.cwd(), '.telemetry-index.json');
}

/**
 * Resolve the persisted budgets JSON path alongside the store file.
 */
export function resolveBudgetsPath(cliBudgets, storePath) {
  if (cliBudgets && String(cliBudgets).trim()) {
    return path.resolve(String(cliBudgets).trim());
  }
  const resolvedStore = resolveStorePath(storePath);
  const parsed = path.parse(resolvedStore);
  return path.join(parsed.dir, `${parsed.name}.budgets.json`);
}
