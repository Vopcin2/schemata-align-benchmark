import fs from 'node:fs';
import path from 'node:path';

export const TRANSCRIPT_RELATIVE_PATH = path.join('.system_generated', 'logs', 'transcript.jsonl');

/**
 * Derive conversation ID from a conversation directory or direct file path.
 *
 * @param {string} resolvedPath
 * @param {boolean} isDirectory
 * @returns {string}
 */
export function deriveConversationId(resolvedPath, isDirectory) {
  if (isDirectory) {
    return path.basename(resolvedPath);
  }

  const parentDir = path.dirname(resolvedPath);
  const parentName = path.basename(parentDir);
  const grandParentDir = path.dirname(parentDir);
  const grandParentName = path.basename(grandParentDir);

  if (parentName === 'logs' && grandParentName === '.system_generated') {
    const convDir = path.dirname(grandParentDir);
    const convName = path.basename(convDir);
    if (convName) {
      return convName;
    }
  }

  const baseName = path.basename(resolvedPath);
  if (baseName.toLowerCase() === 'transcript.jsonl' && parentName) {
    return parentName;
  }

  return path.parse(resolvedPath).name || baseName;
}

/**
 * Resolve a directory or file path to the transcript JSONL file and conversation ID.
 *
 * @param {string} inputPath
 * @returns {{ id: string, filePath: string }}
 */
export function resolveTranscriptInput(inputPath) {
  const resolved = path.resolve(inputPath);

  let stats;
  try {
    stats = fs.statSync(resolved);
  } catch {
    throw new Error(`Path does not exist: ${inputPath}`);
  }

  if (stats.isDirectory()) {
    const filePath = path.join(resolved, TRANSCRIPT_RELATIVE_PATH);
    let fileStats;
    try {
      fileStats = fs.statSync(filePath);
    } catch {
      throw new Error(`Transcript file not found in directory: ${filePath}`);
    }
    if (!fileStats.isFile()) {
      throw new Error(`Transcript path is not a file: ${filePath}`);
    }
    return {
      id: deriveConversationId(resolved, true),
      filePath,
    };
  }

  if (stats.isFile()) {
    return {
      id: deriveConversationId(resolved, false),
      filePath: resolved,
    };
  }

  throw new Error(`Unsupported path type: ${inputPath}`);
}

/**
 * Scan a brain root directory for all conversation directories containing
 * `<id>/.system_generated/logs/transcript.jsonl`.
 *
 * @param {string} brainRoot
 * @returns {Array<{ id: string, filePath: string }>}
 */
export function scanBrainDirectory(brainRoot) {
  const resolvedRoot = path.resolve(brainRoot);

  let rootStats;
  try {
    rootStats = fs.statSync(resolvedRoot);
  } catch {
    throw new Error(`Directory does not exist: ${brainRoot}`);
  }

  if (!rootStats.isDirectory()) {
    throw new Error(`Path is not a directory: ${brainRoot}`);
  }

  const entries = fs.readdirSync(resolvedRoot, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  const conversations = [];

  for (const entry of entries) {
    const convDir = path.join(resolvedRoot, entry.name);
    let isDir = entry.isDirectory();

    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(convDir).isDirectory();
      } catch {
        isDir = false;
      }
    }

    if (!isDir) {
      continue;
    }

    const filePath = path.join(convDir, TRANSCRIPT_RELATIVE_PATH);
    try {
      if (fs.statSync(filePath).isFile()) {
        conversations.push({
          id: entry.name,
          filePath,
        });
      }
    } catch {
      // Skip subdirectories without a transcript file.
    }
  }

  return conversations;
}
