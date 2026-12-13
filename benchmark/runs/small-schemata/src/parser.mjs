import fs from 'node:fs';

function toNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Parse raw JSONL transcript text into PLANNER_RESPONSE turns and malformed line count.
 *
 * @param {string} content
 * @returns {{ turns: Array<{ model: string|null, input_tokens: number, cache_read_tokens: number, output_tokens: number, created_at: string|number|null, tool_calls: Array<unknown> }>, skipped_lines: number }}
 */
export function parseTranscriptContent(content) {
  const cleanContent = content.replace(/^\uFEFF/, '');
  const lines = cleanContent.split(/\r?\n/);

  const turns = [];
  let skipped_lines = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      skipped_lines += 1;
      continue;
    }

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      skipped_lines += 1;
      continue;
    }

    if (record.type === 'PLANNER_RESPONSE') {
      turns.push({
        model: typeof record.model === 'string' && record.model.length > 0 ? record.model : null,
        input_tokens: toNonNegativeNumber(record.input_tokens),
        cache_read_tokens: toNonNegativeNumber(record.cache_read_tokens),
        output_tokens: toNonNegativeNumber(record.output_tokens),
        created_at: record.created_at ?? null,
        tool_calls: Array.isArray(record.tool_calls) ? record.tool_calls : [],
      });
    }
  }

  return { turns, skipped_lines };
}

/**
 * Read and parse a transcript JSONL file from disk.
 *
 * @param {string} filePath
 * @returns {{ turns: Array<{ model: string|null, input_tokens: number, cache_read_tokens: number, output_tokens: number, created_at: string|number|null, tool_calls: Array<unknown> }>, skipped_lines: number }}
 */
export function parseTranscriptFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  return parseTranscriptContent(content);
}
