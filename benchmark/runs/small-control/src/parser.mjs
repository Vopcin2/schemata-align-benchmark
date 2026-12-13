import { readFile } from 'node:fs/promises';

/**
 * Convert a candidate token count to a finite number (defaults to 0).
 *
 * @param {unknown} value
 * @returns {number}
 */
function toFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Parse raw JSONL transcript text into normalized PLANNER_RESPONSE turns
 * and a count of malformed JSON lines.
 *
 * @param {string} content
 * @returns {{
 *   turns: Array<{
 *     model: string,
 *     input_tokens: number,
 *     cache_read_tokens: number,
 *     output_tokens: number,
 *     created_at: string | null,
 *     tool_calls: Array<unknown>
 *   }>,
 *   skippedLines: number
 * }}
 */
export function parseTranscriptContent(content) {
  const turns = [];
  let skippedLines = 0;

  if (!content) {
    return { turns, skippedLines };
  }

  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      skippedLines += 1;
      continue;
    }

    if (
      record !== null &&
      typeof record === 'object' &&
      !Array.isArray(record) &&
      record.type === 'PLANNER_RESPONSE'
    ) {
      turns.push({
        model: typeof record.model === 'string' ? record.model : '',
        input_tokens: toFiniteNumber(record.input_tokens),
        cache_read_tokens: toFiniteNumber(record.cache_read_tokens),
        output_tokens: toFiniteNumber(record.output_tokens),
        created_at: typeof record.created_at === 'string' ? record.created_at : null,
        tool_calls: Array.isArray(record.tool_calls) ? record.tool_calls : [],
      });
    }
  }

  return { turns, skippedLines };
}

/**
 * Read a JSONL transcript file from disk and parse its PLANNER_RESPONSE records.
 *
 * @param {string} transcriptPath
 * @returns {Promise<{ turns: Array<object>, skippedLines: number }>}
 */
export async function parseTranscriptFile(transcriptPath) {
  const content = await readFile(transcriptPath, 'utf8');
  return parseTranscriptContent(content);
}
