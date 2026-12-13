import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseTranscriptFile } from './parser.mjs';

export const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..');
export const DEFAULT_STORE_PATH = path.join(PACKAGE_ROOT, '.telemetry-index.json');

const TRANSCRIPT_REL_PARTS = ['.system_generated', 'logs', 'transcript.jsonl'];

export async function discoverTranscripts(brainRoot) {
  const resolvedRoot = path.resolve(brainRoot);
  let entries;
  try {
    entries = await readdir(resolvedRoot, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const transcripts = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const id = entry.name;
    const filePath = path.join(resolvedRoot, id, ...TRANSCRIPT_REL_PARTS);
    try {
      const fileStat = await stat(filePath);
      if (fileStat.isFile()) {
        transcripts.push({
          id,
          filePath,
          mtimeMs: fileStat.mtimeMs,
          size: fileStat.size,
        });
      }
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
        continue;
      }
      throw err;
    }
  }

  transcripts.sort((a, b) => a.id.localeCompare(b.id));
  return transcripts;
}

export class TelemetryStore {
  constructor({ root, storePath = DEFAULT_STORE_PATH, parseFile = parseTranscriptFile } = {}) {
    if (!root) {
      throw new Error('TelemetryStore needs a root directory path');
    }
    this.root = path.resolve(root);
    this.storePath = path.resolve(storePath);
    this._parseFile = parseFile;
    this._loaded = false;
    this._entries = new Map();
    this._updatedAt = null;
  }

  async load() {
    this._entries.clear();
    try {
      const raw = await readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
        for (const [id, entry] of Object.entries(parsed.sessions)) {
          if (
            entry &&
            typeof entry === 'object' &&
            typeof entry.mtimeMs === 'number' &&
            entry.session &&
            typeof entry.session === 'object'
          ) {
            this._entries.set(id, entry);
          }
        }
        this._updatedAt = typeof parsed.updated_at === 'string' ? parsed.updated_at : null;
      }
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && !(err instanceof SyntaxError))) {
        throw err;
      }
    }
    this._loaded = true;
    return this;
  }

  async save() {
    const sessionsObj = {};
    const sortedIds = [...this._entries.keys()].sort((a, b) => a.localeCompare(b));
    for (const id of sortedIds) {
      sessionsObj[id] = this._entries.get(id);
    }

    const payload = {
      version: 1,
      root: this.root,
      updated_at: this._updatedAt,
      sessions: sessionsObj,
    };

    const dir = path.dirname(this.storePath);
    await mkdir(dir, { recursive: true });

    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;

    await writeFile(tmpPath, serialized, 'utf8');
    try {
      await rename(tmpPath, this.storePath);
    } catch (err) {
      await writeFile(this.storePath, serialized, 'utf8');
      await unlink(tmpPath).catch(() => {});
      if (err && err.code !== 'EPERM' && err.code !== 'EACCES' && err.code !== 'EXDEV') {
        throw err;
      }
    }
  }

  async scan({ force = false } = {}) {
    if (!this._loaded) {
      await this.load();
    }

    const discovered = await discoverTranscripts(this.root);
    const seenIds = new Set();

    let parsedCount = 0;
    let cachedCount = 0;

    for (const item of discovered) {
      seenIds.add(item.id);
      const existing = this._entries.get(item.id);
      const isUnchanged =
        !force &&
        existing &&
        existing.filePath === item.filePath &&
        existing.mtimeMs === item.mtimeMs;

      if (isUnchanged) {
        cachedCount += 1;
        continue;
      }

      const session = await this._parseFile(item.id, item.filePath);
      this._entries.set(item.id, {
        filePath: item.filePath,
        mtimeMs: item.mtimeMs,
        size: item.size,
        session,
      });
      parsedCount += 1;
    }

    let removedCount = 0;
    for (const existingId of [...this._entries.keys()]) {
      if (!seenIds.has(existingId)) {
        this._entries.delete(existingId);
        removedCount += 1;
      }
    }

    this._updatedAt = new Date().toISOString();
    await this.save();

    return {
      ok: true,
      indexed: this._entries.size,
      parsed: parsedCount,
      cached: cachedCount,
      removed: removedCount,
      store: this.storePath,
    };
  }

  getSessions() {
    const list = [];
    for (const entry of this._entries.values()) {
      list.push(entry.session);
    }
    list.sort((a, b) => a.id.localeCompare(b.id));
    return list;
  }

  getSession(id) {
    const entry = this._entries.get(id);
    return entry ? entry.session : null;
  }
}
