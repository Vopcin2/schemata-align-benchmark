import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverTranscriptFiles, parseTranscriptFile } from './parser.mjs';
import { DEFAULT_BUDGETS, normalizeBudgets } from './alerts.mjs';

const STORE_VERSION = 1;

/**
 * Incremental mtime-keyed file-backed JSON telemetry index & budget store.
 */
export class TelemetryStore {
  constructor({ rootDir, storePath }) {
    this.rootDir = rootDir;
    this.storePath = storePath;
    this.state = {
      version: STORE_VERSION,
      rootDir,
      updatedAt: null,
      budgets: normalizeBudgets(DEFAULT_BUDGETS),
      files: {}
    };
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return this.state;
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: STORE_VERSION,
          rootDir: this.rootDir,
          updatedAt: parsed.updatedAt || null,
          budgets: normalizeBudgets(parsed.budgets || DEFAULT_BUDGETS),
          files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {}
        };
      }
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && !(err instanceof SyntaxError))) {
        throw err;
      }
    }
    this.loaded = true;
    return this.state;
  }

  async persist() {
    const dir = path.dirname(this.storePath);
    await fs.mkdir(dir, { recursive: true });
    const payload = JSON.stringify(this.state, null, 2);
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, payload, 'utf8');
    try {
      await fs.rename(tmpPath, this.storePath);
    } catch {
      // Fallback for Windows antivirus/lock races on rename
      await fs.writeFile(this.storePath, payload, 'utf8');
      await fs.unlink(tmpPath).catch(() => {});
    }
  }

  /**
   * Incremental scan: only re-parses files whose mtimeMs or size changed.
   */
  async reindex() {
    await this.load();
    const discovered = await discoverTranscriptFiles(this.rootDir);
    const activeKeys = new Set();

    let parsedCount = 0;
    let cachedCount = 0;
    let removedCount = 0;

    for (const item of discovered) {
      const key = item.filePath;
      activeKeys.add(key);
      const existing = this.state.files[key];
      if (
        existing &&
        existing.mtimeMs === item.mtimeMs &&
        existing.size === item.size &&
        existing.session &&
        existing.session.id === item.sessionId
      ) {
        cachedCount += 1;
        continue;
      }

      const session = await parseTranscriptFile(item);
      this.state.files[key] = {
        sessionId: item.sessionId,
        filePath: item.filePath,
        mtimeMs: item.mtimeMs,
        size: item.size,
        session
      };
      parsedCount += 1;
    }

    for (const existingKey of Object.keys(this.state.files)) {
      if (!activeKeys.has(existingKey)) {
        delete this.state.files[existingKey];
        removedCount += 1;
      }
    }

    this.state.rootDir = this.rootDir;
    this.state.updatedAt = new Date().toISOString();
    await this.persist();

    return {
      indexed: discovered.length,
      parsed: parsedCount,
      cached: cachedCount,
      removed: removedCount,
      updatedAt: this.state.updatedAt
    };
  }

  getSessions() {
    return Object.values(this.state.files)
      .map((entry) => entry.session)
      .filter(Boolean)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  getSessionById(id) {
    for (const entry of Object.values(this.state.files)) {
      if (entry.session && entry.session.id === id) {
        return entry.session;
      }
    }
    return null;
  }

  getBudgets() {
    return normalizeBudgets(this.state.budgets);
  }

  async saveBudgets(budgetsInput) {
    await this.load();
    this.state.budgets = normalizeBudgets(budgetsInput);
    this.state.updatedAt = new Date().toISOString();
    await this.persist();
    return this.getBudgets();
  }
}
