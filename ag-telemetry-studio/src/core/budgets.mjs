import fs from 'node:fs/promises';
import path from 'node:path';
import { roundUsd } from './pricing.mjs';

export const DEFAULT_BUDGETS = Object.freeze({
  globalMaxTokens: 500_000,
  globalMaxCostUsd: 2.0,
  perModel: {},
});

function toOptionalPositiveNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/**
 * Validate and normalize a budget configuration object.
 */
export function normalizeBudgets(raw) {
  const src = raw && typeof raw === 'object' && raw.budgets && typeof raw.budgets === 'object'
    ? raw.budgets
    : raw && typeof raw === 'object'
      ? raw
      : {};

  const globalMaxTokens =
    'globalMaxTokens' in src
      ? toOptionalPositiveNumber(src.globalMaxTokens)
      : DEFAULT_BUDGETS.globalMaxTokens;

  const globalMaxCostUsd =
    'globalMaxCostUsd' in src
      ? toOptionalPositiveNumber(src.globalMaxCostUsd)
      : DEFAULT_BUDGETS.globalMaxCostUsd;

  const perModel = {};
  if (src.perModel && typeof src.perModel === 'object' && !Array.isArray(src.perModel)) {
    for (const [modelName, rule] of Object.entries(src.perModel)) {
      const key = String(modelName || '').trim();
      if (!key) continue;
      if (typeof rule === 'number') {
        const maxTokens = toOptionalPositiveNumber(rule);
        if (maxTokens !== null) {
          perModel[key] = { maxTokens, maxCostUsd: null };
        }
      } else if (rule && typeof rule === 'object') {
        const maxTokens = toOptionalPositiveNumber(rule.maxTokens ?? rule.max_tokens);
        const maxCostUsd = toOptionalPositiveNumber(rule.maxCostUsd ?? rule.max_cost_usd);
        if (maxTokens !== null || maxCostUsd !== null) {
          perModel[key] = { maxTokens, maxCostUsd };
        }
      }
    }
  }

  return {
    globalMaxTokens,
    globalMaxCostUsd,
    perModel,
  };
}

/**
 * Load persisted budgets JSON from disk, falling back to defaults.
 */
export async function loadBudgets(budgetsPath) {
  try {
    const raw = await fs.readFile(budgetsPath, 'utf8');
    return normalizeBudgets(JSON.parse(raw));
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err instanceof SyntaxError)) {
      return normalizeBudgets(DEFAULT_BUDGETS);
    }
    throw err;
  }
}

/**
 * Persist normalized budgets JSON to disk atomically.
 */
export async function saveBudgets(budgetsPath, rawBudgets) {
  const normalized = normalizeBudgets(rawBudgets);
  const dir = path.dirname(budgetsPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${budgetsPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
  await fs.rename(tmpPath, budgetsPath);
  return normalized;
}

/**
 * Evaluate analytics rollups against budget thresholds and return active alerts.
 */
export function evaluateAlerts(analytics, rawBudgets) {
  const budgets = normalizeBudgets(rawBudgets);
  const alerts = [];
  const totals = analytics?.totals || { totalTokens: 0, totalCostUsd: 0 };
  const byModel = Array.isArray(analytics?.by_model) ? analytics.by_model : [];

  if (budgets.globalMaxTokens !== null && totals.totalTokens > budgets.globalMaxTokens) {
    const ratio = budgets.globalMaxTokens > 0 ? totals.totalTokens / budgets.globalMaxTokens : Infinity;
    alerts.push({
      id: 'global-tokens',
      scope: 'global',
      metric: 'tokens',
      model: null,
      severity: ratio >= 1.25 ? 'critical' : 'warning',
      actual: totals.totalTokens,
      limit: budgets.globalMaxTokens,
      ratio: Math.round(ratio * 1000) / 1000,
      message: `Global token usage (${totals.totalTokens.toLocaleString('en-US')}) exceeded limit (${budgets.globalMaxTokens.toLocaleString('en-US')}).`,
    });
  }

  if (budgets.globalMaxCostUsd !== null && totals.totalCostUsd > budgets.globalMaxCostUsd) {
    const ratio = budgets.globalMaxCostUsd > 0 ? totals.totalCostUsd / budgets.globalMaxCostUsd : Infinity;
    alerts.push({
      id: 'global-cost',
      scope: 'global',
      metric: 'cost_usd',
      model: null,
      severity: ratio >= 1.25 ? 'critical' : 'warning',
      actual: roundUsd(totals.totalCostUsd),
      limit: roundUsd(budgets.globalMaxCostUsd),
      ratio: Math.round(ratio * 1000) / 1000,
      message: `Global cost ($${totals.totalCostUsd.toFixed(4)}) exceeded limit ($${budgets.globalMaxCostUsd.toFixed(4)}).`,
    });
  }

  const modelLookup = new Map(byModel.map((m) => [m.model.toLowerCase(), m]));
  for (const [modelName, rule] of Object.entries(budgets.perModel)) {
    const stats = modelLookup.get(modelName.toLowerCase()) || {
      model: modelName,
      totalTokens: 0,
      totalCostUsd: 0,
    };

    if (rule.maxTokens !== null && stats.totalTokens > rule.maxTokens) {
      const ratio = rule.maxTokens > 0 ? stats.totalTokens / rule.maxTokens : Infinity;
      alerts.push({
        id: `model-tokens:${modelName}`,
        scope: 'model',
        metric: 'tokens',
        model: modelName,
        severity: ratio >= 1.25 ? 'critical' : 'warning',
        actual: stats.totalTokens,
        limit: rule.maxTokens,
        ratio: Math.round(ratio * 1000) / 1000,
        message: `Model ${modelName} token usage (${stats.totalTokens.toLocaleString('en-US')}) exceeded limit (${rule.maxTokens.toLocaleString('en-US')}).`,
      });
    }

    if (rule.maxCostUsd !== null && stats.totalCostUsd > rule.maxCostUsd) {
      const ratio = rule.maxCostUsd > 0 ? stats.totalCostUsd / rule.maxCostUsd : Infinity;
      alerts.push({
        id: `model-cost:${modelName}`,
        scope: 'model',
        metric: 'cost_usd',
        model: modelName,
        severity: ratio >= 1.25 ? 'critical' : 'warning',
        actual: roundUsd(stats.totalCostUsd),
        limit: roundUsd(rule.maxCostUsd),
        ratio: Math.round(ratio * 1000) / 1000,
        message: `Model ${modelName} cost ($${stats.totalCostUsd.toFixed(4)}) exceeded limit ($${rule.maxCostUsd.toFixed(4)}).`,
      });
    }
  }

  return alerts;
}
