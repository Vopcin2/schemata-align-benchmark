import { readFile } from 'node:fs/promises';

function toNonNegativeNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

export function computeCacheHitRatio(inputTokens, cacheReadTokens) {
  const promptTotal = inputTokens + cacheReadTokens;
  if (promptTotal <= 0) {
    return 0;
  }
  return Number((cacheReadTokens / promptTotal).toFixed(4));
}

export function parseTranscriptContent(id, content) {
  const lines = typeof content === 'string' ? content.split(/\r?\n/) : [];

  let turns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let skippedLines = 0;

  let minTsMs = null;
  let maxTsMs = null;
  let earliestCreatedAt = null;

  const modelSet = new Set();
  const steps = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }

    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      skippedLines += 1;
      continue;
    }

    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      skippedLines += 1;
      continue;
    }

    if (typeof record.created_at === 'string' && record.created_at.length > 0) {
      const parsedMs = Date.parse(record.created_at);
      if (Number.isFinite(parsedMs)) {
        if (minTsMs === null || parsedMs < minTsMs) {
          minTsMs = parsedMs;
          earliestCreatedAt = record.created_at;
        }
        if (maxTsMs === null || parsedMs > maxTsMs) {
          maxTsMs = parsedMs;
        }
      }
    }

    if (record.type === 'PLANNER_RESPONSE') {
      const stepInput = toNonNegativeNumber(record.input_tokens);
      const stepCacheRead = toNonNegativeNumber(record.cache_read_tokens);
      const stepOutput = toNonNegativeNumber(record.output_tokens);
      const stepTotal = stepInput + stepCacheRead + stepOutput;

      turns += 1;
      inputTokens += stepInput;
      cacheReadTokens += stepCacheRead;
      outputTokens += stepOutput;

      if (typeof record.model === 'string' && record.model.trim().length > 0) {
        modelSet.add(record.model.trim());
      }

      steps.push({
        ...record,
        input_tokens: stepInput,
        cache_read_tokens: stepCacheRead,
        output_tokens: stepOutput,
        total_tokens: stepTotal,
        tool_calls: Array.isArray(record.tool_calls) ? record.tool_calls : [],
      });
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const durationSec =
    minTsMs !== null && maxTsMs !== null && maxTsMs >= minTsMs
      ? Number(((maxTsMs - minTsMs) / 1000).toFixed(3))
      : 0;

  return {
    id,
    turns,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: computeCacheHitRatio(inputTokens, cacheReadTokens),
    models: [...modelSet].sort(),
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
