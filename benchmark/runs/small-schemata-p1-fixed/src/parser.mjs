import { readFile } from 'node:fs/promises';

/**
 * Parses JSONL transcript content into structured objects while counting malformed lines.
 * Blank or whitespace-only lines are ignored without incrementing skippedLines.
 *
 * @param {string} content
 * @returns {{ records: Array<Record<string, unknown>>, skippedLines: number }}
 */
export function parseTranscriptContent(content) {
  const records = [];
  let skippedLines = 0;

  if (!content) {
    return { records, skippedLines };
  }

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        skippedLines += 1;
        continue;
      }
      records.push(parsed);
    } catch {
      skippedLines += 1;
    }
  }

  return { records, skippedLines };
}

/**
 * Reads and parses a JSONL transcript file from disk.
 *
 * @param {string} filePath
 * @returns {Promise<{ records: Array<Record<string, unknown>>, skippedLines: number }>}
 */
export async function parseTranscriptFile(filePath) {
  const content = await readFile(filePath, 'utf8');
  return parseTranscriptContent(content);
}
