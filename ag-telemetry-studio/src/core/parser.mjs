import fs from 'node:fs/promises';
import path from 'node:path';
import { estimateSessionCost, estimateStepCost } from './pricing.mjs';

/**
 * Discover Antigravity transcript.jsonl files under a brain root directory.
 */
export async function discoverTranscripts(rootDir) {
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const dirEntries = entries.filter((entry) => entry.isDirectory());
  const found = [];
  const BATCH_SIZE = 24;

  for (let i = 0; i < dirEntries.length; i += BATCH_SIZE) {
    const batch = dirEntries.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (entry) => {
        const sessionId = entry.name;
        const candidates = [
          path.join(rootDir, sessionId, '.system_generated', 'logs', 'transcript.jsonl'),
          path.join(rootDir, sessionId, 'transcript.jsonl'),
        ];
        for (const candidate of candidates) {
          try {
            const stat = await fs.stat(candidate);
            if (stat.isFile()) {
              return {
                sessionId,
                transcriptPath: candidate,
                mtimeMs: stat.mtimeMs,
                fileSize: stat.size,
              };
            }
          } catch {
            // candidate absent
          }
        }
        return null;
      })
    );
    for (const item of batchResults) {
      if (item) found.push(item);
    }
  }

  found.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return found;
}

/**
 * Parse raw JSONL transcript content into a normalized session object.
 */
export function parseTranscriptContent(rawText, sessionId, meta = {}) {
  const lines = String(rawText || '').split(/\r?\n/);
  const steps = [];
  let corruptedLines = 0;

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let turnCount = 0;
  let toolCallCount = 0;
  let truncatedCount = 0;
  let prompt = '';
  let startedAt = null;
  let endedAt = null;

  const modelTokenMap = new Map();
  const modelOrder = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      corruptedLines += 1;
      continue;
    }

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      corruptedLines += 1;
      continue;
    }

    const stepInput = Number(entry.input_tokens) || 0;
    const stepCache = Number(entry.cache_read_tokens) || 0;
    const stepOutput = Number(entry.output_tokens) || 0;
    const stepTotal = stepInput + stepCache + stepOutput;
    const toolCalls = Array.isArray(entry.tool_calls)
      ? entry.tool_calls.map((tc) => ({
          id: tc?.id ? String(tc.id) : '',
          name: tc?.name ? String(tc.name) : 'unknown',
        }))
      : [];
    const truncatedFields = Array.isArray(entry.truncated_fields)
      ? entry.truncated_fields.map((f) => String(f))
      : [];
    const createdAt = typeof entry.created_at === 'string' && entry.created_at.trim()
      ? entry.created_at.trim()
      : null;
    const model = typeof entry.model === 'string' && entry.model.trim()
      ? entry.model.trim()
      : null;
    const content = typeof entry.content === 'string' ? entry.content : '';

    const normalizedStep = {
      stepIndex: Number.isFinite(Number(entry.step_index)) ? Number(entry.step_index) : steps.length,
      source: typeof entry.source === 'string' ? entry.source : 'UNKNOWN',
      type: typeof entry.type === 'string' ? entry.type : 'UNKNOWN',
      status: typeof entry.status === 'string' ? entry.status : 'UNKNOWN',
      createdAt,
      model,
      inputTokens: stepInput,
      cacheReadTokens: stepCache,
      outputTokens: stepOutput,
      totalTokens: stepTotal,
      toolCalls,
      content,
      truncatedFields,
    };
    normalizedStep.cost = estimateStepCost(normalizedStep);
    steps.push(normalizedStep);

    inputTokens += stepInput;
    cacheReadTokens += stepCache;
    outputTokens += stepOutput;
    toolCallCount += toolCalls.length;
    if (truncatedFields.length > 0) truncatedCount += 1;
    if (normalizedStep.type === 'PLANNER_RESPONSE' || stepTotal > 0) {
      turnCount += 1;
    }
    if (!prompt && normalizedStep.type === 'USER_INPUT' && content) {
      prompt = content;
    }
    if (createdAt) {
      if (!startedAt || createdAt < startedAt) startedAt = createdAt;
      if (!endedAt || createdAt > endedAt) endedAt = createdAt;
    }
    if (model) {
      if (!modelTokenMap.has(model)) {
        modelOrder.push(model);
        modelTokenMap.set(model, 0);
      }
      modelTokenMap.set(model, modelTokenMap.get(model) + stepTotal);
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const promptInputDenominator = inputTokens + cacheReadTokens;
  const cacheHitRate = promptInputDenominator > 0
    ? Math.round((cacheReadTokens / promptInputDenominator) * 10000) / 10000
    : 0;

  let primaryModel = 'unknown';
  let maxModelTokens = -1;
  for (const m of modelOrder) {
    const t = modelTokenMap.get(m) || 0;
    if (t > maxModelTokens) {
      maxModelTokens = t;
      primaryModel = m;
    }
  }

  const cost = estimateSessionCost(steps);
  const startMs = startedAt ? Date.parse(startedAt) : NaN;
  const endMs = endedAt ? Date.parse(endedAt) : NaN;
  const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(0, endMs - startMs)
    : 0;
  const day = startedAt && /^\d{4}-\d{2}-\d{2}/.test(startedAt)
    ? startedAt.slice(0, 10)
    : 'unknown';

  return {
    id: sessionId,
    transcriptPath: meta.transcriptPath || '',
    mtimeMs: Number(meta.mtimeMs) || 0,
    fileSize: Number(meta.fileSize) || 0,
    prompt,
    model: primaryModel,
    models: modelOrder,
    day,
    startedAt,
    endedAt,
    durationMs,
    stepCount: steps.length,
    turnCount,
    toolCallCount,
    truncatedCount,
    corruptedLines,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    cacheHitRate,
    inputCostUsd: cost.inputCostUsd,
    cacheReadCostUsd: cost.cacheReadCostUsd,
    outputCostUsd: cost.outputCostUsd,
    totalCostUsd: cost.totalCostUsd,
    cacheSavingsUsd: cost.cacheSavingsUsd,
    steps,
  };
}

/**
 * Read and parse a transcript.jsonl file from disk.
 */
export async function parseTranscriptFile(transcriptPath, sessionId, statInfo = null) {
  const stats = statInfo || (await fs.stat(transcriptPath));
  const content = await fs.readFile(transcriptPath, 'utf8');
  return parseTranscriptContent(content, sessionId, {
    transcriptPath,
    mtimeMs: stats.mtimeMs,
    fileSize: stats.size ?? stats.fileSize ?? 0,
  });
}
