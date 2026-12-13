import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_MODEL_PRICING = Object.freeze({
  inputPerMillion: 1.0,
  cacheReadPerMillion: 0.25,
  outputPerMillion: 4.0,
});

export const MODEL_PRICING = Object.freeze({
  'gemini-2.5-flash': Object.freeze({
    inputPerMillion: 0.15,
    cacheReadPerMillion: 0.0375,
    outputPerMillion: 0.6,
  }),
  'gemini-2.5-pro': Object.freeze({
    inputPerMillion: 1.25,
    cacheReadPerMillion: 0.3125,
    outputPerMillion: 10.0,
  }),
  'gemini-4-neon-high': Object.freeze({
    inputPerMillion: 2.5,
    cacheReadPerMillion: 0.625,
    outputPerMillion: 15.0,
  }),
});

export function getModelPricing(model) {
  if (typeof model === 'string' && Object.hasOwn(MODEL_PRICING, model)) {
    return MODEL_PRICING[model];
  }
  return DEFAULT_MODEL_PRICING;
}

function roundUsd(value) {
  const rounded = Number(value.toFixed(6));
  return rounded === 0 ? 0 : rounded;
}

export function computeTokensCostUsd(model, { inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 }) {
  const pricing = getModelPricing(model);
  const cost =
    (inputTokens * pricing.inputPerMillion +
      cacheReadTokens * pricing.cacheReadPerMillion +
      outputTokens * pricing.outputPerMillion) /
    1_000_000;
  return roundUsd(cost);
}

export function getSessionModelUsage(session) {
  const usageByModel = new Map();
  const steps = Array.isArray(session.steps) ? session.steps : [];

  if (steps.length > 0) {
    for (const step of steps) {
      const modelName =
        typeof step.model === 'string' && step.model.trim().length > 0
          ? step.model.trim()
          : 'unknown';
      const inputTokens = typeof step.input_tokens === 'number' ? step.input_tokens : 0;
      const cacheReadTokens = typeof step.cache_read_tokens === 'number' ? step.cache_read_tokens : 0;
      const outputTokens = typeof step.output_tokens === 'number' ? step.output_tokens : 0;
      const totalTokens = inputTokens + cacheReadTokens + outputTokens;

      let entry = usageByModel.get(modelName);
      if (!entry) {
        entry = {
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cost_usd: 0,
        };
        usageByModel.set(modelName, entry);
      }

      entry.input_tokens += inputTokens;
      entry.cache_read_tokens += cacheReadTokens;
      entry.output_tokens += outputTokens;
      entry.total_tokens += totalTokens;
    }

    for (const [modelName, entry] of usageByModel.entries()) {
      entry.cost_usd = computeTokensCostUsd(modelName, {
        inputTokens: entry.input_tokens,
        cacheReadTokens: entry.cache_read_tokens,
        outputTokens: entry.output_tokens,
      });
    }
    return usageByModel;
  }

  const models = Array.isArray(session.models) ? session.models : [];
  if (models.length === 1) {
    const modelName = models[0];
    usageByModel.set(modelName, {
      input_tokens: session.input_tokens || 0,
      cache_read_tokens: session.cache_read_tokens || 0,
      output_tokens: session.output_tokens || 0,
      total_tokens: session.total_tokens || 0,
      cost_usd: computeTokensCostUsd(modelName, {
        inputTokens: session.input_tokens || 0,
        cacheReadTokens: session.cache_read_tokens || 0,
        outputTokens: session.output_tokens || 0,
      }),
    });
  }

  return usageByModel;
}

export function estimateSessionCostUsd(session) {
  const usageByModel = getSessionModelUsage(session);
  if (usageByModel.size > 0) {
    let total = 0;
    for (const entry of usageByModel.values()) {
      total += entry.cost_usd;
    }
    return roundUsd(total);
  }

  const fallbackModel =
    Array.isArray(session.models) && session.models.length > 0 ? session.models[0] : null;
  return computeTokensCostUsd(fallbackModel, {
    inputTokens: session.input_tokens || 0,
    cacheReadTokens: session.cache_read_tokens || 0,
    outputTokens: session.output_tokens || 0,
  });
}

export function deriveBudgetPath(storePath) {
  const resolved = path.resolve(storePath);
  return path.join(path.dirname(resolved), 'budgets.json');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseOptionalNonNegativeNumber(value, fieldName) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`Invalid ${fieldName}: must be a non-negative finite number`);
  }
  return value;
}

export function validateBudgets(input) {
  if (!isPlainObject(input)) {
    throw new RangeError('Budget payload must be a JSON object');
  }

  const normalized = {};

  const globalMaxTokens = parseOptionalNonNegativeNumber(input.globalMaxTokens, 'globalMaxTokens');
  if (globalMaxTokens !== undefined) {
    normalized.globalMaxTokens = globalMaxTokens;
  }

  const globalMaxCostUsd = parseOptionalNonNegativeNumber(
    input.globalMaxCostUsd,
    'globalMaxCostUsd',
  );
  if (globalMaxCostUsd !== undefined) {
    normalized.globalMaxCostUsd = globalMaxCostUsd;
  }

  const perModelNormalized = {};
  if (input.perModel !== undefined && input.perModel !== null) {
    if (!isPlainObject(input.perModel)) {
      throw new RangeError('Invalid perModel: must be an object mapping model names to limits');
    }

    for (const modelName of Object.keys(input.perModel).sort((a, b) => a.localeCompare(b))) {
      const trimmedModel = modelName.trim();
      if (trimmedModel.length === 0) {
        throw new RangeError('Invalid perModel: model name cannot be empty');
      }
      const rawLimits = input.perModel[modelName];
      if (!isPlainObject(rawLimits)) {
        throw new RangeError(`Invalid perModel.${trimmedModel}: must be an object`);
      }

      const modelLimits = {};
      const maxTokens = parseOptionalNonNegativeNumber(
        rawLimits.maxTokens,
        `perModel.${trimmedModel}.maxTokens`,
      );
      if (maxTokens !== undefined) {
        modelLimits.maxTokens = maxTokens;
      }

      const maxCostUsd = parseOptionalNonNegativeNumber(
        rawLimits.maxCostUsd,
        `perModel.${trimmedModel}.maxCostUsd`,
      );
      if (maxCostUsd !== undefined) {
        modelLimits.maxCostUsd = maxCostUsd;
      }

      if (Object.keys(modelLimits).length > 0) {
        perModelNormalized[trimmedModel] = modelLimits;
      }
    }
  }

  normalized.perModel = perModelNormalized;
  return normalized;
}

export class BudgetStore {
  constructor({ budgetPath, storePath } = {}) {
    if (budgetPath) {
      this.budgetPath = path.resolve(budgetPath);
    } else if (storePath) {
      this.budgetPath = deriveBudgetPath(storePath);
    } else {
      throw new Error('BudgetStore needs either budgetPath or storePath');
    }
  }

  async load() {
    try {
      const raw = await readFile(this.budgetPath, 'utf8');
      const parsed = JSON.parse(raw);
      return validateBudgets(parsed);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err instanceof SyntaxError || err instanceof RangeError)) {
        return { perModel: {} };
      }
      throw err;
    }
  }

  async get() {
    return this.load();
  }

  async save(input) {
    const normalized = validateBudgets(input);
    const dir = path.dirname(this.budgetPath);
    await mkdir(dir, { recursive: true });

    const serialized = JSON.stringify(normalized, null, 2);
    const tmpPath = `${this.budgetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;

    await writeFile(tmpPath, serialized, 'utf8');
    try {
      await rename(tmpPath, this.budgetPath);
    } catch (err) {
      await writeFile(this.budgetPath, serialized, 'utf8');
      await unlink(tmpPath).catch(() => {});
      if (err && err.code !== 'EPERM' && err.code !== 'EACCES' && err.code !== 'EXDEV') {
        throw err;
      }
    }

    return normalized;
  }
}
