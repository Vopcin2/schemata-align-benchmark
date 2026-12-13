import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * USD pricing rates per 1,000,000 tokens by model.
 */
export const MODEL_PRICING_PER_MILLION = {
  'gemini-4-neon-high': { input: 2.5, cache_read: 0.25, output: 15.0 },
  'gemini-2.5-pro': { input: 1.25, cache_read: 0.125, output: 10.0 },
  'gemini-2.5-flash': { input: 0.15, cache_read: 0.0375, output: 0.6 },
};

export const DEFAULT_PRICING_PER_MILLION = {
  input: 1.0,
  cache_read: 0.1,
  output: 5.0,
};

export function deriveBudgetPath(storePath) {
  const resolved = path.resolve(storePath);
  const dir = path.dirname(resolved);
  const ext = path.extname(resolved);
  const base = ext ? path.basename(resolved, ext) : path.basename(resolved);
  return path.join(dir, `${base}.budgets.json`);
}

export function getModelRates(modelName) {
  if (typeof modelName === 'string' && Object.prototype.hasOwnProperty.call(MODEL_PRICING_PER_MILLION, modelName)) {
    return MODEL_PRICING_PER_MILLION[modelName];
  }
  return DEFAULT_PRICING_PER_MILLION;
}

export function estimateTokensCostUsd(modelName, inputTokens, cacheReadTokens, outputTokens) {
  const rates = getModelRates(modelName);
  const input = Math.max(0, Number(inputTokens) || 0);
  const cacheRead = Math.max(0, Number(cacheReadTokens) || 0);
  const output = Math.max(0, Number(outputTokens) || 0);
  const usd =
    (input * rates.input + cacheRead * rates.cache_read + output * rates.output) / 1_000_000;
  return Number(usd.toFixed(6));
}

export function computeSessionUsageByModel(session) {
  const usage = new Map();
  const steps = Array.isArray(session.steps) ? session.steps : [];

  if (steps.length > 0) {
    for (const step of steps) {
      const modelName =
        typeof step.model === 'string' && step.model.length > 0 ? step.model : 'unknown';
      const input = Math.max(0, Number(step.input_tokens) || 0);
      const cacheRead = Math.max(0, Number(step.cache_read_tokens) || 0);
      const output = Math.max(0, Number(step.output_tokens) || 0);

      let entry = usage.get(modelName);
      if (!entry) {
        entry = {
          turns: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cost_usd: 0,
        };
        usage.set(modelName, entry);
      }

      entry.turns += 1;
      entry.input_tokens += input;
      entry.cache_read_tokens += cacheRead;
      entry.output_tokens += output;
      entry.total_tokens += input + cacheRead + output;
    }

    for (const [modelName, entry] of usage.entries()) {
      entry.cost_usd = estimateTokensCostUsd(
        modelName,
        entry.input_tokens,
        entry.cache_read_tokens,
        entry.output_tokens,
      );
    }
  } else if (Array.isArray(session.models) && session.models.length > 0) {
    const primary = session.models[0];
    usage.set(primary, {
      turns: Number(session.turns) || 0,
      input_tokens: Number(session.input_tokens) || 0,
      cache_read_tokens: Number(session.cache_read_tokens) || 0,
      output_tokens: Number(session.output_tokens) || 0,
      total_tokens: Number(session.total_tokens) || 0,
      cost_usd: estimateTokensCostUsd(
        primary,
        session.input_tokens,
        session.cache_read_tokens,
        session.output_tokens,
      ),
    });
  }

  return usage;
}

export function estimateSessionCostUsd(session) {
  const usage = computeSessionUsageByModel(session);
  if (usage.size === 0) {
    return estimateTokensCostUsd(
      null,
      session.input_tokens,
      session.cache_read_tokens,
      session.output_tokens,
    );
  }
  let total = 0;
  for (const entry of usage.values()) {
    total += entry.cost_usd;
  }
  return Number(total.toFixed(6));
}

function validateNonNegativeNumber(value, fieldName) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid "${fieldName}": must be a non-negative finite number`);
  }
  return value;
}

export function validateAndNormalizeBudgets(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Budget payload must be a JSON object');
  }

  const normalized = {};

  if (input.globalMaxTokens !== undefined && input.globalMaxTokens !== null) {
    normalized.globalMaxTokens = validateNonNegativeNumber(
      input.globalMaxTokens,
      'globalMaxTokens',
    );
  }

  if (input.globalMaxCostUsd !== undefined && input.globalMaxCostUsd !== null) {
    normalized.globalMaxCostUsd = validateNonNegativeNumber(
      input.globalMaxCostUsd,
      'globalMaxCostUsd',
    );
  }

  const perModel = {};
  if (input.perModel !== undefined && input.perModel !== null) {
    if (typeof input.perModel !== 'object' || Array.isArray(input.perModel)) {
      throw new Error('Invalid "perModel": must be an object mapping model names to limits');
    }
    for (const [modelName, rawLimits] of Object.entries(input.perModel)) {
      if (!modelName || typeof rawLimits !== 'object' || rawLimits === null || Array.isArray(rawLimits)) {
        throw new Error(`Invalid perModel entry for "${modelName}": must be an object`);
      }
      const entry = {};
      if (rawLimits.maxTokens !== undefined && rawLimits.maxTokens !== null) {
        entry.maxTokens = validateNonNegativeNumber(
          rawLimits.maxTokens,
          `perModel.${modelName}.maxTokens`,
        );
      }
      if (rawLimits.maxCostUsd !== undefined && rawLimits.maxCostUsd !== null) {
        entry.maxCostUsd = validateNonNegativeNumber(
          rawLimits.maxCostUsd,
          `perModel.${modelName}.maxCostUsd`,
        );
      }
      perModel[modelName] = entry;
    }
  }

  normalized.perModel = perModel;
  return normalized;
}

export function createEmptyBudgets() {
  return { perModel: {} };
}

export class BudgetStore {
  constructor({ storePath, budgetPath } = {}) {
    if (!budgetPath && !storePath) {
      throw new Error('BudgetStore requires either budgetPath or storePath');
    }
    this.budgetPath = path.resolve(budgetPath || deriveBudgetPath(storePath));
  }

  async get() {
    try {
      const raw = await readFile(this.budgetPath, 'utf8');
      const parsed = JSON.parse(raw);
      return validateAndNormalizeBudgets(parsed);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return createEmptyBudgets();
      }
      return createEmptyBudgets();
    }
  }

  async save(input) {
    const normalized = validateAndNormalizeBudgets(input);
    const dir = path.dirname(this.budgetPath);
    await mkdir(dir, { recursive: true });

    const payload = JSON.stringify(normalized, null, 2);
    const tempPath = `${this.budgetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tempPath, payload, 'utf8');
      await rename(tempPath, this.budgetPath);
    } catch {
      await writeFile(this.budgetPath, payload, 'utf8');
    }

    return normalized;
  }
}
