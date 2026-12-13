import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const TRANSCRIPT_RELATIVE_PATH = [
  '.system_generated',
  'logs',
  'transcript.jsonl',
];

/**
 * Derive conversation ID from a direct transcript file path.
 * If the file lives at <conv-dir>/.system_generated/logs/<file>, use <conv-dir>.
 * Otherwise, use the filename without extension.
 *
 * @param {string} filePath
 * @returns {string}
 */
export function deriveConversationId(filePath) {
  const resolved = path.resolve(filePath);
  const parentDir = path.dirname(resolved);
  const grandParentDir = path.dirname(parentDir);
  const convDir = path.dirname(grandParentDir);

  if (
    path.basename(parentDir) === 'logs' &&
    path.basename(grandParentDir) === '.system_generated'
  ) {
    const convName = path.basename(convDir);
    if (convName) {
      return convName;
    }
  }

  const parsed = path.parse(resolved);
  return parsed.name || parsed.base;
}

/**
 * Resolve an input path (conversation directory or direct transcript file)
 * into a concrete transcript file path and conversation ID.
 *
 * @param {string} inputPath
 * @returns {Promise<{ transcriptPath: string, id: string }>}
 */
export async function resolveTranscriptTarget(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Input path is required.');
  }

  const resolvedPath = path.resolve(inputPath);
  let stats;
  try {
    stats = await stat(resolvedPath);
  } catch (err) {
    throw new Error(`Path not found: ${inputPath}`, { cause: err });
  }

  if (stats.isDirectory()) {
    const transcriptPath = path.join(resolvedPath, ...TRANSCRIPT_RELATIVE_PATH);
    let fileStats;
    try {
      fileStats = await stat(transcriptPath);
    } catch (err) {
      throw new Error(`Transcript file not found in directory: ${transcriptPath}`, {
        cause: err,
      });
    }

    if (!fileStats.isFile()) {
      throw new Error(`Transcript path is not a file: ${transcriptPath}`);
    }

    const id = path.basename(resolvedPath) || 'unknown';
    return { transcriptPath, id };
  }

  if (stats.isFile()) {
    return {
      transcriptPath: resolvedPath,
      id: deriveConversationId(resolvedPath),
    };
  }

  throw new Error(`Unsupported path type: ${inputPath}`);
}

/**
 * Scan a brain root directory for conversation subdirectories containing
 * `.system_generated/logs/transcript.jsonl`.
 *
 * @param {string} brainRoot
 * @returns {Promise<Array<{ transcriptPath: string, id: string }>>}
 */
export async function resolveBrainDirectory(brainRoot) {
  if (!brainRoot || typeof brainRoot !== 'string') {
    throw new Error('Brain root directory path is required.');
  }

  const resolvedRoot = path.resolve(brainRoot);
  let rootStats;
  try {
    rootStats = await stat(resolvedRoot);
  } catch (err) {
    throw new Error(`Path not found: ${brainRoot}`, { cause: err });
  }

  if (!rootStats.isDirectory()) {
    throw new Error(`Path is not a directory: ${brainRoot}`);
  }

  const entries = await readdir(resolvedRoot, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const targets = [];

  for (const entry of entries) {
    const convDir = path.join(resolvedRoot, entry.name);
    let isDir = entry.isDirectory();

    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = (await stat(convDir)).isDirectory();
      } catch {
        isDir = false;
      }
    }

    if (!isDir) {
      continue;
    }

    const transcriptPath = path.join(convDir, ...TRANSCRIPT_RELATIVE_PATH);
    try {
      const fileStats = await stat(transcriptPath);
      if (fileStats.isFile()) {
        targets.push({ transcriptPath, id: entry.name });
      }
    } catch {
      // Skip subdirectories without a transcript file.
    }
  }

  return targets;
}
