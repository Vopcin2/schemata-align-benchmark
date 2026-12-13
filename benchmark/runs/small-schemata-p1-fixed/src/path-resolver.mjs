import { stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Resolves a conversation directory or direct transcript file path.
 * Returns the transcript file path and derived conversation ID.
 *
 * @param {string} inputPath
 * @returns {Promise<{ id: string, filePath: string }>}
 */
export async function resolveTranscriptInput(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Input path is required.');
  }

  const resolved = path.resolve(inputPath);
  let stats;
  try {
    stats = await stat(resolved);
  } catch {
    throw new Error(`Path not found: ${inputPath}`);
  }

  if (stats.isDirectory()) {
    const id = path.basename(resolved);
    const filePath = path.join(resolved, '.system_generated', 'logs', 'transcript.jsonl');
    let fileStats;
    try {
      fileStats = await stat(filePath);
    } catch {
      throw new Error(`Transcript file not found in directory: ${filePath}`);
    }
    if (!fileStats.isFile()) {
      throw new Error(`Transcript path is not a file: ${filePath}`);
    }
    return { id, filePath };
  }

  if (stats.isFile()) {
    return {
      id: deriveIdFromFilePath(resolved),
      filePath: resolved,
    };
  }

  throw new Error(`Unsupported path type: ${inputPath}`);
}

/**
 * Derives conversation ID from a direct transcript file path.
 * Uses the conversation directory name when located under `.system_generated/logs/`,
 * otherwise falls back to the filename stem.
 *
 * @param {string} resolvedFilePath
 * @returns {string}
 */
export function deriveIdFromFilePath(resolvedFilePath) {
  const logsDir = path.dirname(resolvedFilePath);
  const sysGenDir = path.dirname(logsDir);
  const convDir = path.dirname(sysGenDir);

  if (
    path.basename(logsDir) === 'logs' &&
    path.basename(sysGenDir) === '.system_generated' &&
    path.basename(convDir)
  ) {
    return path.basename(convDir);
  }

  const parsed = path.parse(resolvedFilePath);
  return parsed.name || path.basename(resolvedFilePath);
}
