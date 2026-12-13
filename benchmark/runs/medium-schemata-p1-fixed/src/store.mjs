import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTranscriptFile } from './parser.mjs';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_STORE_PATH = path.resolve(MODULE_DIR, '..', 'telemetry-index.json');

/**
 * Discover all <id>/.system_generated/logs/transcript.jsonl files under brainRoot.
 * @param {string} brainRoot
 * @returns {Promise<Array<{ id: string, filePath: string, mtimeMs: number }>>}
 */
export async function discoverTranscripts(brainRoot) {
  const resolvedRoot = path.resolve(brainRoot);
  let dirEntries;
  try {
    dirEntries = await fs.readdir(resolvedRoot, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const results = [];
  for (const entry of dirEntries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const transcriptPath = path.join(
      resolvedRoot,
      entry.name,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    try {
      const stat = await fs.stat(transcriptPath);
      if (stat.isFile()) {
        results.push({
          id: entry.name,
          filePath: transcriptPath,
          mtimeMs: stat.mtimeMs
        });
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  results.sort((a, b) => a.id.localeCompare(b.id));
  return results;
}

/**
 * File-backed incremental telemetry index keyed by each transcript's mtimeMs.
 */
export class TelemetryStore {
  /**
   * @param {{ root: string, storePath?: string, parseFile?: (id: string, filePath: string) => Promise<object> }} options
   */
  constructor({ root, storePath = DEFAULT_STORE_PATH, parseFile = parseTranscriptFile }) {
    if (!root) {
      throw new Error('TelemetryStore requires a root directory');
    }
    this.root = path.resolve(root);
    this.storePath = path.resolve(storePath);
    this.parseFile = parseFile;
    this.entries = {};
    this.loaded = false;
  }

  async load() {
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
        this.loaded = true;
        return true;
      }
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && !(err instanceof SyntaxError))) {
        throw err;
      }
    }
    this.entries = {};
    this.loaded = true;
    return false;
  }

  async save() {
    const dir = path.dirname(this.storePath);
    await fs.mkdir(dir, { recursive: true });

    const payload = JSON.stringify(
      {
        version: 1,
        root: this.root,
        updated_at: new Date().toISOString(),
        entries: this.entries
      },
      null,
      2
    );

    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, payload, 'utf8');
    try {
      await fs.rename(tmpPath, this.storePath);
    } catch {
      await fs.writeFile(this.storePath, payload, 'utf8');
      await fs.rm(tmpPath, { force: true });
    }
  }

  /**
   * Scan brainRoot incrementally, skipping unchanged transcripts based on mtimeMs.
   */
  async scan() {
    const existed = await this.load();
    const discovered = await discoverTranscripts(this.root);

    const nextEntries = {};
    let parsed = 0;
    let cached = 0;
    let removed = 0;
    let dirty = !existed;

    for (const item of discovered) {
      const existing = this.entries[item.id];
      if (
        existing &&
        existing.mtimeMs === item.mtimeMs &&
        existing.filePath === item.filePath &&
        existing.session
      ) {
        nextEntries[item.id] = existing;
        cached += 1;
      } else {
        const session = await this.parseFile(item.id, item.filePath);
        nextEntries[item.id] = {
          filePath: item.filePath,
          mtimeMs: item.mtimeMs,
          session
        };
        parsed += 1;
        dirty = true;
      }
    }

    for (const existingId of Object.keys(this.entries)) {
      if (!Object.prototype.hasOwnProperty.call(nextEntries, existingId)) {
        removed += 1;
        dirty = true;
      }
    }

    this.entries = nextEntries;
    if (dirty) {
      await this.save();
    }

    return {
      ok: true,
      indexed: Object.keys(this.entries).length,
      parsed,
      cached,
      removed,
      store: this.storePath
    };
  }

  getSessions() {
    return Object.keys(this.entries)
      .sort((a, b) => a.localeCompare(b))
      .map((id) => this.entries[id].session);
  }

  getSessionSummaries() {
    return this.getSessions().map((session) => {
      const { steps: _steps, ...summary } = session;
      return summary;
    });
  }

  getSessionById(id) {
    const entry = this.entries[id];
    return entry ? entry.session : null;
  }
}
