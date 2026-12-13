import { readFile } from 'node:fs/promises';

function toNonNegativeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

export function computeCacheHitRatio(inputTokens, cacheReadTokens) {
  const totalPromptTokens = inputTokens + cacheReadTokens;
  if (totalPromptTokens <= 0) {
    return 0;
  }
  return Number((cacheReadTokens / totalPromptTokens).toFixed(4));
}

export function parseTranscriptContent(id, content) {
  const lines = content.split(/\r?\n/);

  let turns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let skippedLines = 0;
  let minTimestampMs = Infinity;
  let maxTimestampMs = -Infinity;
  let earliestCreatedAt = null;

  const modelSet = new Set();
  const steps = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      skippedLines += 1;
      continue;
    }

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      skippedLines += 1;
      continue;
    }

    if (typeof record.created_at === 'string') {
      const ts = Date.parse(record.created_at);
      if (!Number.isNaN(ts)) {
        if (ts < minTimestampMs) {
          minTimestampMs = ts;
          earliestCreatedAt = record.created_at;
        }
        if (ts > maxTimestampMs) {
          maxTimestampMs = ts;
        }
      }
    }

    if (record.type === 'PLANNER_RESPONSE') {
      turns += 1;
      inputTokens += toNonNegativeNumber(record.input_tokens);
      cacheReadTokens += toNonNegativeNumber(record.cache_read_tokens);
      outputTokens += toNonNegativeNumber(record.output_tokens);

      if (typeof record.model === 'string' && record.model.length > 0) {
        modelSet.add(record.model);
      }

      steps.push(record);
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const durationSec =
    minTimestampMs !== Infinity && maxTimestampMs >= minTimestampMs
      ? Number(((maxTimestampMs - minTimestampMs) / 1000).toFixed(3))
      : 0;

  return {
    id,
    turns,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: computeCacheHitRatio(inputTokens, cacheReadTokens),
    models: [...modelSet],
    skipped_lines: skippedLines,
    duration_sec: durationSec,
    created_at: earliestCreatedAt,
    steps,
  };
}

export async function parseTranscriptFile(id, filePath) {
  const content = await readFile(filePath, 'utf8');
  return parseTranscriptContent(id, content);
}
