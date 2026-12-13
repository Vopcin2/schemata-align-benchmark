import fs from 'node:fs/promises';
import path from 'node:path';
import { createDefaultBudgets, normalizeBudgets } from './alerts.mjs';
import { discoverTranscripts, parseTranscriptFile } from './parser.mjs';

const STORE_VERSION = 1;

function createEmptyStoreState(rootDir) {
  return {
    version: STORE_VERSION,
    rootDir,
    updatedAt: null,
    budgets: createDefaultBudgets(),
    files: {},
  };
}

export class TelemetryStore {
  constructor({ rootDir, storePath }) {
    this.rootDir = path.resolve(rootDir);
    this.storePath = path.resolve(storePath);
    this.state = createEmptyStoreState(this.rootDir);
    this.loaded = false;
  }

  async load() {
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.version === STORE_VERSION) {
        this.state = {
          version: STORE_VERSION,
          rootDir: this.rootDir,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
          budgets: parsed.budgets ? normalizeBudgets(parsed.budgets) : createDefaultBudgets(),
          files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
        };
      } else {
        this.state = createEmptyStoreState(this.rootDir);
      }
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && !(err instanceof SyntaxError))) {
        throw err;
      }
      this.state = createEmptyStoreState(this.rootDir);
    }
    this.loaded = true;
    return this.state;
  }

  async save() {
    const dir = path.dirname(this.storePath);
    await fs.mkdir(dir, { recursive: true });
    const serialized = JSON.stringify(this.state, null, 2);
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, serialized, 'utf8');
    try {
      await fs.rename(tmpPath, this.storePath);
    } catch {
      await fs.writeFile(this.storePath, serialized, 'utf8');
      await fs.unlink(tmpPath).catch(() => {});
    }
  }

  async sync({ force = false } = {}) {
    if (!this.loaded) {
      await this.load();
    }

    const discovered = await discoverTranscripts(this.rootDir);
    const seenIds = new Set();
    let updated = 0;
    let cached = 0;
    let removed = 0;

    for (const item of discovered) {
      seenIds.add(item.sessionId);
      const existing = this.state.files[item.sessionId];
      const isFresh =
        !force &&
        existing &&
        existing.filePath === item.filePath &&
        existing.mtimeMs === item.mtimeMs &&
        existing.size === item.size &&
        existing.session;

      if (isFresh) {
        cached += 1;
        continue;
      }

      const session = await parseTranscriptFile(item.sessionId, item.filePath, item);
      this.state.files[item.sessionId] = {
        filePath: item.filePath,
        mtimeMs: item.mtimeMs,
        size: item.size,
        session,
      };
      updated += 1;
    }

    for (const existingId of Object.keys(this.state.files)) {
      if (!seenIds.has(existingId)) {
        delete this.state.files[existingId];
        removed += 1;
      }
    }

    this.state.rootDir = this.rootDir;
    this.state.updatedAt = new Date().toISOString();
    await this.save();

    return {
      total: seenIds.size,
      updated,
      cached,
      removed,
      updatedAt: this.state.updatedAt,
    };
  }

  getSessions() {
    return Object.values(this.state.files)
      .map((entry) => entry.session)
      .filter(Boolean)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  getSession(sessionId) {
    const entry = this.state.files[sessionId];
    return entry?.session ?? null;
  }

  getBudgets() {
    return structuredClone(this.state.budgets);
  }

  async setBudgets(nextBudgets) {
    if (!this.loaded) {
      await this.load();
    }
    const normalized = normalizeBudgets(nextBudgets);
    this.state.budgets = normalized;
    this.state.updatedAt = new Date().toISOString();
    await this.save();
    return this.getBudgets();
  }

  getMeta() {
    return {
      rootDir: this.rootDir,
      storePath: this.storePath,
      updatedAt: this.state.updatedAt,
      sessions: Object.keys(this.state.files).length,
    };
  }
}
