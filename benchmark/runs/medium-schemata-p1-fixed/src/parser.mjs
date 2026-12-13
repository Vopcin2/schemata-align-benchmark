import fs from 'node:fs/promises';

/**
 * Compute cache hit ratio as cache_read_tokens / (input_tokens + cache_read_tokens).
 * @param {number} inputTokens
 * @param {number} cacheReadTokens
 * @returns {number}
 */
export function computeCacheHitRatio(inputTokens, cacheReadTokens) {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) {
    return 0;
  }
  return Number((cacheReadTokens / denom).toFixed(4));
}

function toNonNegNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Parse raw JSONL transcript content into a session telemetry record.
 * Skips malformed JSON lines and handles empty content cleanly.
 * @param {string} id
 * @param {string} rawText
 */
export function parseTranscriptContent(id, rawText) {
  const lines = rawText.length === 0 ? [] : rawText.split(/\r?\n/);

  let skippedLines = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  const modelsSet = new Set();
  const steps = [];

  let minTs = Infinity;
  let maxTs = -Infinity;
  let minCreatedAt = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }

    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      skippedLines += 1;
      continue;
    }

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      skippedLines += 1;
      continue;
    }

    if (typeof entry.created_at === 'string') {
      const ts = Date.parse(entry.created_at);
      if (Number.isFinite(ts)) {
        if (ts < minTs) {
          minTs = ts;
          minCreatedAt = entry.created_at;
        }
        if (ts > maxTs) {
          maxTs = ts;
        }
      }
    }

    if (entry.type === 'PLANNER_RESPONSE') {
      const inp = toNonNegNumber(entry.input_tokens);
      const cacheRead = toNonNegNumber(entry.cache_read_tokens);
      const out = toNonNegNumber(entry.output_tokens);
      const stepTotal = inp + cacheRead + out;

      inputTokens += inp;
      cacheReadTokens += cacheRead;
      outputTokens += out;

      if (typeof entry.model === 'string' && entry.model.trim().length > 0) {
        modelsSet.add(entry.model.trim());
      }

      steps.push({
        ...entry,
        input_tokens: inp,
        cache_read_tokens: cacheRead,
        output_tokens: out,
        total_tokens: stepTotal
      });
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const durationSec =
    Number.isFinite(minTs) && Number.isFinite(maxTs) && maxTs >= minTs
      ? Number(((maxTs - minTs) / 1000).toFixed(3))
      : 0;

  return {
    id,
    turns: steps.length,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: computeCacheHitRatio(inputTokens, cacheReadTokens),
    models: Array.from(modelsSet).sort(),
    skipped_lines: skippedLines,
    duration_sec: durationSec,
    created_at: minCreatedAt,
    steps
  };
}

/**
 * Read and parse a transcript.jsonl file from disk.
 * @param {string} id
 * @param {string} filePath
 */
export async function parseTranscriptFile(id, filePath) {
  const rawText = await fs.readFile(filePath, 'utf8');
  return parseTranscriptContent(id, rawText);
}
