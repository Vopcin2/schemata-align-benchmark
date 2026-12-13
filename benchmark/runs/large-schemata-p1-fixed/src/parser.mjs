import fs from 'node:fs/promises';
import path from 'node:path';
import { estimateTokenCost, roundUsd } from './pricing.mjs';

function safeNonNegInt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

export function roundRate(value) {
  return Math.round((Number(value) || 0) * 10_000) / 10_000;
}

export function computeCacheHitRate(inputTokens, cacheReadTokens) {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) return 0;
  return roundRate(cacheReadTokens / denom);
}

async function fileExists(filePath) {
  try {
    const st = await fs.stat(filePath);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

/**
 * Discovers transcript.jsonl files beneath <rootDir>.
 * Primary layout: <rootDir>/<sessionId>/.system_generated/logs/transcript.jsonl
 * Fallback layout: <rootDir>/<sessionId>/transcript.jsonl
 */
export async function discoverTranscriptFiles(rootDir) {
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return [];
    }
    throw err;
  }

  const discovered = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionId = entry.name;
    const sessionDir = path.join(rootDir, sessionId);
    const primary = path.join(sessionDir, '.system_generated', 'logs', 'transcript.jsonl');
    const primaryStat = await fileExists(primary);
    if (primaryStat) {
      discovered.push({
        sessionId,
        filePath: primary,
        mtimeMs: primaryStat.mtimeMs,
        size: primaryStat.size
      });
      continue;
    }
    const fallback = path.join(sessionDir, 'transcript.jsonl');
    const fallbackStat = await fileExists(fallback);
    if (fallbackStat) {
      discovered.push({
        sessionId,
        filePath: fallback,
        mtimeMs: fallbackStat.mtimeMs,
        size: fallbackStat.size
      });
    }
  }

  discovered.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return discovered;
}

export function parseTranscriptContent(rawContent, meta = {}) {
  const {
    sessionId = 'unknown',
    filePath = '',
    mtimeMs = 0,
    size = typeof rawContent === 'string' ? Buffer.byteLength(rawContent, 'utf8') : 0
  } = meta;

  const text = typeof rawContent === 'string' ? rawContent : '';
  const lines = text.split(/\r?\n/);

  const steps = [];
  const modelBreakdown = {};
  let corruptedLines = 0;
  let truncatedSteps = 0;
  let prompt = '';
  let startedAt = null;
  let endedAt = null;
  let turnCount = 0;
  let toolCallCount = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let totalCostUsd = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      corruptedLines += 1;
      continue;
    }

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      corruptedLines += 1;
      continue;
    }

    const stepIndex = Number.isInteger(record.step_index) ? record.step_index : steps.length;
    const createdAt = typeof record.created_at === 'string' ? record.created_at : null;
    if (createdAt) {
      if (!startedAt || createdAt < startedAt) startedAt = createdAt;
      if (!endedAt || createdAt > endedAt) endedAt = createdAt;
    }

    const stepModel = typeof record.model === 'string' && record.model.trim() ? record.model.trim() : null;
    const stepInput = safeNonNegInt(record.input_tokens);
    const stepCache = safeNonNegInt(record.cache_read_tokens);
    const stepOutput = safeNonNegInt(record.output_tokens);
    const stepTotal = stepInput + stepCache + stepOutput;
    const stepCacheRate = computeCacheHitRate(stepInput, stepCache);

    const toolCalls = Array.isArray(record.tool_calls)
      ? record.tool_calls
          .filter((tc) => tc && typeof tc === 'object')
          .map((tc) => ({
            id: typeof tc.id === 'string' ? tc.id : '',
            name: typeof tc.name === 'string' ? tc.name : 'unknown'
          }))
      : [];

    const truncatedFields = Array.isArray(record.truncated_fields)
      ? record.truncated_fields.filter((f) => typeof f === 'string')
      : [];

    if (truncatedFields.length > 0) {
      truncatedSteps += 1;
    }

    const contentStr = typeof record.content === 'string' ? record.content : '';
    if (!prompt && (record.type === 'USER_INPUT' || record.source === 'USER_EXPLICIT') && contentStr) {
      prompt = contentStr;
    }

    const hasTokenUsage = stepTotal > 0 || Boolean(stepModel) || record.type === 'PLANNER_RESPONSE';
    const stepCost = hasTokenUsage && stepTotal > 0
      ? estimateTokenCost({
          model: stepModel,
          input_tokens: stepInput,
          cache_read_tokens: stepCache,
          output_tokens: stepOutput
        })
      : 0;

    if (hasTokenUsage && (stepModel || record.type === 'PLANNER_RESPONSE')) {
      turnCount += 1;
    }

    toolCallCount += toolCalls.length;
    inputTokens += stepInput;
    cacheReadTokens += stepCache;
    outputTokens += stepOutput;
    totalCostUsd += stepCost;

    if (stepModel) {
      if (!modelBreakdown[stepModel]) {
        modelBreakdown[stepModel] = {
          model: stepModel,
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cache_hit_rate: 0,
          estimated_cost_usd: 0
        };
      }
      const mb = modelBreakdown[stepModel];
      mb.turns += 1;
      mb.input_tokens += stepInput;
      mb.cache_read_tokens += stepCache;
      mb.output_tokens += stepOutput;
      mb.total_tokens += stepTotal;
      mb.estimated_cost_usd = roundUsd(mb.estimated_cost_usd + stepCost);
      mb.cache_hit_rate = computeCacheHitRate(mb.input_tokens, mb.cache_read_tokens);
    }

    steps.push({
      step_index: stepIndex,
      source: typeof record.source === 'string' ? record.source : 'UNKNOWN',
      type: typeof record.type === 'string' ? record.type : 'UNKNOWN',
      status: typeof record.status === 'string' ? record.status : 'UNKNOWN',
      created_at: createdAt,
      model: stepModel,
      input_tokens: stepInput,
      cache_read_tokens: stepCache,
      output_tokens: stepOutput,
      total_tokens: stepTotal,
      cache_hit_rate: stepCacheRate,
      estimated_cost_usd: stepCost,
      tool_calls: toolCalls,
      truncated_fields: truncatedFields,
      content: contentStr.length > 400 ? `${contentStr.slice(0, 400)}...` : contentStr
    });
  }

  const models = Object.keys(modelBreakdown);
  let primaryModel = 'unknown';
  if (models.length === 1) {
    primaryModel = models[0];
  } else if (models.length > 1) {
    primaryModel = models
      .slice()
      .sort((a, b) => modelBreakdown[b].total_tokens - modelBreakdown[a].total_tokens)[0];
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  let durationMs = 0;
  if (startedAt && endedAt) {
    const diff = Date.parse(endedAt) - Date.parse(startedAt);
    durationMs = Number.isFinite(diff) && diff >= 0 ? diff : 0;
  }

  return {
    id: sessionId,
    source_path: filePath,
    mtime_ms: mtimeMs,
    file_size: size,
    prompt,
    started_at: startedAt,
    ended_at: endedAt,
    duration_ms: durationMs,
    model: primaryModel,
    models,
    step_count: steps.length,
    turn_count: turnCount,
    tool_call_count: toolCallCount,
    corrupted_lines: corruptedLines,
    truncated_steps: truncatedSteps,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_rate: computeCacheHitRate(inputTokens, cacheReadTokens),
    estimated_cost_usd: roundUsd(totalCostUsd),
    model_breakdown: modelBreakdown,
    steps
  };
}

export async function parseTranscriptFile({ sessionId, filePath, mtimeMs, size }) {
  const raw = await fs.readFile(filePath, 'utf8');
  return parseTranscriptContent(raw, { sessionId, filePath, mtimeMs, size });
}
