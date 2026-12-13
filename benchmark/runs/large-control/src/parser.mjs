import fs from 'node:fs/promises';
import path from 'node:path';
import { calculateTokenCost, roundRate, roundUsd } from './pricing.mjs';

const CANDIDATE_TRANSCRIPT_PATHS = [
  ['.system_generated', 'logs', 'transcript.jsonl'],
  ['transcript.jsonl'],
];

function safeNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.trunc(num);
}

function normalizeIsoTimestamp(value) {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function normalizeToolCalls(rawToolCalls) {
  if (!Array.isArray(rawToolCalls)) return [];
  return rawToolCalls
    .filter((tc) => tc && typeof tc === 'object')
    .map((tc, index) => ({
      id: typeof tc.id === 'string' && tc.id.length > 0 ? tc.id : `tc_${index}`,
      name: typeof tc.name === 'string' && tc.name.length > 0 ? tc.name : 'unknown_tool',
    }));
}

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

  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const discovered = [];
  for (const sessionId of dirs) {
    for (const segments of CANDIDATE_TRANSCRIPT_PATHS) {
      const candidatePath = path.join(rootDir, sessionId, ...segments);
      try {
        const stats = await fs.stat(candidatePath);
        if (stats.isFile()) {
          discovered.push({
            sessionId,
            filePath: candidatePath,
            mtimeMs: stats.mtimeMs,
            size: stats.size,
          });
          break;
        }
      } catch (err) {
        if (err && err.code !== 'ENOENT') {
          throw err;
        }
      }
    }
  }

  return discovered;
}

export function parseTranscriptContent(sessionId, rawText, meta = {}) {
  const lines = typeof rawText === 'string' ? rawText.split(/\r?\n/) : [];
  const steps = [];
  let corruptedLines = 0;

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let totalCostRaw = 0;
  let totalCacheSavingsRaw = 0;
  let turnCount = 0;
  let toolCallCount = 0;
  let truncatedSteps = 0;
  let promptPreview = '';

  const modelTokenTotals = new Map();
  const modelsSeen = [];
  const toolsSeen = new Set();

  let minTimeMs = Infinity;
  let maxTimeMs = -Infinity;
  let startedAt = null;
  let endedAt = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;

    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      corruptedLines += 1;
      continue;
    }

    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      corruptedLines += 1;
      continue;
    }

    const stepIndex = Number.isInteger(obj.step_index)
      ? obj.step_index
      : Number.isInteger(obj.stepIndex)
        ? obj.stepIndex
        : steps.length;
    const source = typeof obj.source === 'string' ? obj.source : 'UNKNOWN';
    const type = typeof obj.type === 'string' ? obj.type : 'GENERIC';
    const status = typeof obj.status === 'string' ? obj.status : 'DONE';
    const createdAt = normalizeIsoTimestamp(obj.created_at ?? obj.createdAt);
    const model =
      typeof obj.model === 'string' && obj.model.trim().length > 0
        ? obj.model.trim()
        : null;

    const usage = obj.usage && typeof obj.usage === 'object' ? obj.usage : {};
    const stepInput = safeNonNegativeInt(
      obj.input_tokens ?? obj.inputTokens ?? usage.input_tokens ?? usage.prompt_tokens ?? 0,
    );
    const stepCacheRead = safeNonNegativeInt(
      obj.cache_read_tokens ??
        obj.cacheReadTokens ??
        usage.cache_read_tokens ??
        usage.cached_tokens ??
        0,
    );
    const stepOutput = safeNonNegativeInt(
      obj.output_tokens ??
        obj.outputTokens ??
        usage.output_tokens ??
        usage.completion_tokens ??
        0,
    );
    const stepTotal = stepInput + stepCacheRead + stepOutput;
    const stepPromptTotal = stepInput + stepCacheRead;
    const stepCacheRate =
      stepPromptTotal > 0 ? roundRate(stepCacheRead / stepPromptTotal) : 0;

    const toolCalls = normalizeToolCalls(obj.tool_calls ?? obj.toolCalls);
    for (const tc of toolCalls) {
      toolsSeen.add(tc.name);
    }

    const content = typeof obj.content === 'string' ? obj.content : null;
    const truncatedFields = Array.isArray(obj.truncated_fields)
      ? obj.truncated_fields.filter((f) => typeof f === 'string')
      : [];

    if (!promptPreview && type === 'USER_INPUT' && content) {
      promptPreview = content.replace(/\s+/g, ' ').trim().slice(0, 160);
    }

    if (createdAt) {
      const ms = Date.parse(createdAt);
      if (ms < minTimeMs) {
        minTimeMs = ms;
        startedAt = createdAt;
      }
      if (ms > maxTimeMs) {
        maxTimeMs = ms;
        endedAt = createdAt;
      }
    }

    let cost = {
      inputCostUsd: 0,
      cacheReadCostUsd: 0,
      outputCostUsd: 0,
      totalCostUsd: 0,
      cacheSavingsUsd: 0,
    };
    if (stepTotal > 0 || model) {
      cost = calculateTokenCost({
        model,
        inputTokens: stepInput,
        cacheReadTokens: stepCacheRead,
        outputTokens: stepOutput,
      });
    }

    const isModelTurn = Boolean(model) || type === 'PLANNER_RESPONSE';
    if (isModelTurn) {
      turnCount += 1;
    }

    if (model) {
      if (!modelTokenTotals.has(model)) {
        modelsSeen.push(model);
      }
      modelTokenTotals.set(model, (modelTokenTotals.get(model) || 0) + stepTotal);
    }

    if (truncatedFields.length > 0) {
      truncatedSteps += 1;
    }

    inputTokens += stepInput;
    cacheReadTokens += stepCacheRead;
    outputTokens += stepOutput;
    totalCostRaw += cost.totalCostUsd;
    totalCacheSavingsRaw += cost.cacheSavingsUsd;
    toolCallCount += toolCalls.length;

    steps.push({
      stepIndex,
      source,
      type,
      status,
      createdAt,
      model,
      inputTokens: stepInput,
      cacheReadTokens: stepCacheRead,
      outputTokens: stepOutput,
      totalTokens: stepTotal,
      cacheHitRate: stepCacheRate,
      costUsd: cost.totalCostUsd,
      cacheSavingsUsd: cost.cacheSavingsUsd,
      toolCalls,
      content,
      truncatedFields,
    });
  }

  let primaryModel = 'unknown';
  let highestModelTokens = -1;
  for (const model of modelsSeen) {
    const tokens = modelTokenTotals.get(model) || 0;
    if (tokens > highestModelTokens) {
      highestModelTokens = tokens;
      primaryModel = model;
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const totalPromptTokens = inputTokens + cacheReadTokens;
  const cacheHitRate =
    totalPromptTokens > 0 ? roundRate(cacheReadTokens / totalPromptTokens) : 0;
  const durationMs =
    startedAt && endedAt ? Math.max(0, maxTimeMs - minTimeMs) : 0;

  return {
    id: sessionId,
    filePath: meta.filePath ?? null,
    mtimeMs: meta.mtimeMs ?? null,
    size: meta.size ?? Buffer.byteLength(rawText || '', 'utf8'),
    promptPreview,
    model: primaryModel,
    models: modelsSeen,
    startedAt,
    endedAt,
    durationMs,
    stepCount: steps.length,
    turnCount,
    toolCallCount,
    toolsUsed: Array.from(toolsSeen),
    corruptedLines,
    truncatedSteps,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    cacheHitRate,
    costUsd: roundUsd(totalCostRaw),
    cacheSavingsUsd: roundUsd(totalCacheSavingsRaw),
    steps,
  };
}

export async function parseTranscriptFile(sessionId, filePath, statInfo = null) {
  const stats = statInfo ?? (await fs.stat(filePath));
  const rawText = await fs.readFile(filePath, 'utf8');
  return parseTranscriptContent(sessionId, rawText, {
    filePath,
    mtimeMs: stats.mtimeMs,
    size: stats.size,
  });
}
