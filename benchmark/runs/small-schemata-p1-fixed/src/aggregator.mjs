/**
 * Converts a raw numeric field into a finite non-negative number (or 0).
 *
 * @param {unknown} value
 * @returns {number}
 */
function toSafeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Aggregates parsed JSONL records into the contract metrics summary object.
 *
 * @param {{ id: string, records: Array<Record<string, unknown>>, skippedLines: number }} input
 * @returns {{
 *   id: string,
 *   turns: number,
 *   input_tokens: number,
 *   cache_read_tokens: number,
 *   output_tokens: number,
 *   total_tokens: number,
 *   cache_hit_ratio: number,
 *   models: string[],
 *   skipped_lines: number,
 *   duration_sec: number
 * }}
 */
export function aggregateMetrics({ id, records, skippedLines }) {
  let turns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  const modelSet = new Set();
  let minTs = Infinity;
  let maxTs = -Infinity;

  for (const record of records) {
    if (typeof record.created_at === 'string') {
      const ts = Date.parse(record.created_at);
      if (Number.isFinite(ts)) {
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      }
    }

    if (record.type === 'PLANNER_RESPONSE') {
      turns += 1;
      inputTokens += toSafeNumber(record.input_tokens);
      cacheReadTokens += toSafeNumber(record.cache_read_tokens);
      outputTokens += toSafeNumber(record.output_tokens);

      if (typeof record.model === 'string' && record.model.trim().length > 0) {
        modelSet.add(record.model.trim());
      }
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const cacheDenom = inputTokens + cacheReadTokens;
  const cacheHitRatio = cacheDenom > 0 ? cacheReadTokens / cacheDenom : 0;
  const durationSec =
    Number.isFinite(minTs) && Number.isFinite(maxTs) && maxTs > minTs
      ? (maxTs - minTs) / 1000
      : 0;

  return {
    id,
    turns,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: cacheHitRatio,
    models: Array.from(modelSet),
    skipped_lines: skippedLines,
    duration_sec: durationSec,
  };
}
