import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseTranscriptFile } from './parser.mjs';

export const DEFAULT_STORE_PATH = path.resolve(
  import.meta.dirname,
  '..',
  '.telemetry-index.json',
);

export class TelemetryStore {
  constructor({ rootDir, storePath = DEFAULT_STORE_PATH, parseFile = parseTranscriptFile } = {}) {
    if (!rootDir) {
      throw new Error('TelemetryStore requires a rootDir option.');
    }
    this.rootDir = path.resolve(rootDir);
    this.storePath = path.resolve(storePath);
    this.parseFile = parseFile;
    this.entries = {};
    this._loaded = false;
    this._fileExists = false;
  }

  async load() {
    try {
      const raw = await readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
      } else {
        this.entries = {};
      }
      this._fileExists = true;
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        // Corrupt or unreadable index file: start fresh cleanly.
        this.entries = {};
      } else {
        this.entries = {};
      }
      this._fileExists = false;
    }
    this._loaded = true;
  }

  async save() {
    const dir = path.dirname(this.storePath);
    await mkdir(dir, { recursive: true });

    const payload = JSON.stringify(
      {
        version: 1,
        rootDir: this.rootDir,
        updated_at: new Date().toISOString(),
        entries: this.entries,
      },
      null,
      2,
    );

    const tempPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tempPath, payload, 'utf8');
      await rename(tempPath, this.storePath);
    } catch {
      await writeFile(this.storePath, payload, 'utf8');
    }
    this._fileExists = true;
  }

  async scan({ force = false } = {}) {
    if (!this._loaded) {
      await this.load();
    }

    let dirents;
    try {
      dirents = await readdir(this.rootDir, { withFileTypes: true });
    } catch (err) {
      throw new Error(`Failed to read brain root "${this.rootDir}": ${err.message}`);
    }

    const nextEntries = {};
    let parsed = 0;
    let cached = 0;

    for (const dirent of dirents) {
      if (!dirent.isDirectory()) {
        continue;
      }

      const id = dirent.name;
      const transcriptPath = path.join(
        this.rootDir,
        id,
        '.system_generated',
        'logs',
        'transcript.jsonl',
      );

      let fileStat;
      try {
        fileStat = await stat(transcriptPath);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          continue;
        }
        throw err;
      }

      if (!fileStat.isFile()) {
        continue;
      }

      const existing = this.entries[id];
      const isUnchanged =
        !force &&
        existing &&
        existing.filePath === transcriptPath &&
        existing.mtimeMs === fileStat.mtimeMs &&
        existing.size === fileStat.size &&
        existing.session &&
        existing.session.id === id;

      if (isUnchanged) {
        nextEntries[id] = existing;
        cached += 1;
      } else {
        const session = await this.parseFile(id, transcriptPath);
        nextEntries[id] = {
          mtimeMs: fileStat.mtimeMs,
          size: fileStat.size,
          filePath: transcriptPath,
          session,
        };
        parsed += 1;
      }
    }

    let removed = 0;
    for (const oldId of Object.keys(this.entries)) {
      if (!Object.prototype.hasOwnProperty.call(nextEntries, oldId)) {
        removed += 1;
      }
    }

    this.entries = nextEntries;

    if (!this._fileExists || parsed > 0 || removed > 0 || force) {
      await this.save();
    }

    return {
      ok: true,
      indexed: Object.keys(this.entries).length,
      parsed,
      cached,
      removed,
      store: this.storePath,
    };
  }

  getSessions() {
    return Object.keys(this.entries)
      .sort()
      .map((id) => this.entries[id].session);
  }

  getSessionById(id) {
    const entry = this.entries[id];
    return entry ? entry.session : null;
  }

  getSessionCount() {
    return Object.keys(this.entries).length;
  }
}
