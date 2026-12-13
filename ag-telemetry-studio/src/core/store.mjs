import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverTranscripts, parseTranscriptFile } from './parser.mjs';

const INDEX_VERSION = 1;

function stripSteps(session) {
  const { steps, ...summary } = session;
  return summary;
}

/**
 * Incremental mtime-keyed file-backed JSON index for Antigravity telemetry sessions.
 */
export class TelemetryStore {
  constructor({ rootDir, storePath }) {
    this.rootDir = rootDir;
    this.storePath = storePath;
    this.sessions = new Map();
    this.updatedAt = null;
    this.loaded = false;
  }

  async load() {
    this.sessions.clear();
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === INDEX_VERSION && Array.isArray(parsed.sessions)) {
        for (const session of parsed.sessions) {
          if (session && typeof session.id === 'string') {
            this.sessions.set(session.id, session);
          }
        }
        this.updatedAt = parsed.updatedAt || null;
      }
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && !(err instanceof SyntaxError))) {
        throw err;
      }
    }
    this.loaded = true;
    return this;
  }

  async save() {
    const dir = path.dirname(this.storePath);
    await fs.mkdir(dir, { recursive: true });
    const payload = {
      version: INDEX_VERSION,
      rootDir: this.rootDir,
      updatedAt: this.updatedAt,
      sessions: Array.from(this.sessions.values()),
    };
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmpPath, this.storePath);
  }

  /**
   * Synchronize index incrementally using file mtimeMs and size.
   */
  async sync() {
    if (!this.loaded) {
      await this.load();
    }

    const discovered = await discoverTranscripts(this.rootDir);
    const seenIds = new Set();
    let parsedCount = 0;
    let cachedCount = 0;
    let removedCount = 0;

    for (const item of discovered) {
      seenIds.add(item.sessionId);
      const existing = this.sessions.get(item.sessionId);
      const isUnchanged =
        existing &&
        existing.transcriptPath === item.transcriptPath &&
        existing.mtimeMs === item.mtimeMs &&
        existing.fileSize === item.fileSize;

      if (isUnchanged) {
        cachedCount += 1;
        continue;
      }

      const parsed = await parseTranscriptFile(item.transcriptPath, item.sessionId, item);
      this.sessions.set(item.sessionId, parsed);
      parsedCount += 1;
    }

    for (const existingId of Array.from(this.sessions.keys())) {
      if (!seenIds.has(existingId)) {
        this.sessions.delete(existingId);
        removedCount += 1;
      }
    }

    this.updatedAt = new Date().toISOString();
    await this.save();

    return {
      indexed: this.sessions.size,
      parsed: parsedCount,
      cached: cachedCount,
      removed: removedCount,
      updatedAt: this.updatedAt,
    };
  }

  async reindex() {
    return this.sync();
  }

  getSessionCount() {
    return this.sessions.size;
  }

  getAllSessionsWithSteps() {
    return Array.from(this.sessions.values());
  }

  listSessionSummaries() {
    return Array.from(this.sessions.values(), stripSteps);
  }

  getSession(id) {
    return this.sessions.get(id) || null;
  }
}
