import { roundRate, roundUsd } from './pricing.mjs';

export function createDefaultBudgets() {
  return {
    globalMaxTokens: null,
    globalMaxCostUsd: null,
    perModel: {},
  };
}

function parseOptionalLimit(value, fieldName) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    const err = new Error(`Invalid budget value for ${fieldName}: must be a non-negative number or null.`);
    err.statusCode = 400;
    throw err;
  }
  return num;
}

export function normalizeBudgets(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    const err = new Error('Budget payload must be a JSON object.');
    err.statusCode = 400;
    throw err;
  }

  const globalMaxTokens = parseOptionalLimit(input.globalMaxTokens, 'globalMaxTokens');
  const globalMaxCostUsd = parseOptionalLimit(input.globalMaxCostUsd, 'globalMaxCostUsd');

  const perModel = {};
  if (input.perModel !== undefined && input.perModel !== null) {
    if (typeof input.perModel !== 'object' || Array.isArray(input.perModel)) {
      const err = new Error('Invalid perModel budget map: must be an object.');
      err.statusCode = 400;
      throw err;
    }

    for (const [rawModel, cfg] of Object.entries(input.perModel)) {
      const model = rawModel.trim();
      if (!model) continue;
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
        const err = new Error(`Invalid perModel entry for "${model}": must be an object.`);
        err.statusCode = 400;
        throw err;
      }
      const maxTokens = parseOptionalLimit(cfg.maxTokens, `perModel.${model}.maxTokens`);
      const maxCostUsd = parseOptionalLimit(cfg.maxCostUsd, `perModel.${model}.maxCostUsd`);
      if (maxTokens !== null || maxCostUsd !== null) {
        perModel[model] = { maxTokens, maxCostUsd };
      }
    }
  }

  return {
    globalMaxTokens,
    globalMaxCostUsd,
    perModel,
  };
}

function buildAlert({ id, scope, model, metric, current, limit, unit }) {
  const ratio = limit > 0 ? roundRate(current / limit) : current > 0 ? 999 : 1;
  const severity = ratio >= 1.25 ? 'critical' : 'warning';
  const targetLabel = scope === 'global' ? 'Global' : `Model ${model}`;
  const formattedCurrent =
    unit === 'USD' ? `$${roundUsd(current).toFixed(4)}` : `${Math.round(current).toLocaleString('en-US')} tokens`;
  const formattedLimit =
    unit === 'USD' ? `$${roundUsd(limit).toFixed(4)}` : `${Math.round(limit).toLocaleString('en-US')} tokens`;

  return {
    id,
    scope,
    model,
    metric,
    severity,
    current: unit === 'USD' ? roundUsd(current) : current,
    limit: unit === 'USD' ? roundUsd(limit) : limit,
    ratio,
    message: `${targetLabel} ${metric} (${formattedCurrent}) exceeded budget (${formattedLimit}).`,
  };
}

export function evaluateAlerts(analytics, budgetsInput) {
  const budgets = budgetsInput ? normalizeBudgets(budgetsInput) : createDefaultBudgets();
  const alerts = [];
  const totals = analytics?.totals ?? { totalTokens: 0, costUsd: 0 };

  if (budgets.globalMaxTokens !== null && totals.totalTokens > budgets.globalMaxTokens) {
    alerts.push(
      buildAlert({
        id: 'global:tokens',
        scope: 'global',
        model: null,
        metric: 'tokens',
        current: totals.totalTokens,
        limit: budgets.globalMaxTokens,
        unit: 'tokens',
      }),
    );
  }

  if (budgets.globalMaxCostUsd !== null && totals.costUsd > budgets.globalMaxCostUsd) {
    alerts.push(
      buildAlert({
        id: 'global:costUsd',
        scope: 'global',
        model: null,
        metric: 'costUsd',
        current: totals.costUsd,
        limit: budgets.globalMaxCostUsd,
        unit: 'USD',
      }),
    );
  }

  const byModelMap = new Map();
  for (const row of analytics?.by_model ?? []) {
    byModelMap.set(row.model, row);
  }

  for (const [model, limits] of Object.entries(budgets.perModel)) {
    const modelStats = byModelMap.get(model) ?? { totalTokens: 0, costUsd: 0 };
    if (limits.maxTokens !== null && modelStats.totalTokens > limits.maxTokens) {
      alerts.push(
        buildAlert({
          id: `model:${model}:tokens`,
          scope: 'model',
          model,
          metric: 'tokens',
          current: modelStats.totalTokens,
          limit: limits.maxTokens,
          unit: 'tokens',
        }),
      );
    }
    if (limits.maxCostUsd !== null && modelStats.costUsd > limits.maxCostUsd) {
      alerts.push(
        buildAlert({
          id: `model:${model}:costUsd`,
          scope: 'model',
          model,
          metric: 'costUsd',
          current: modelStats.costUsd,
          limit: limits.maxCostUsd,
          unit: 'USD',
        }),
      );
    }
  }

  const severityOrder = { critical: 0, warning: 1 };
  alerts.sort((a, b) => {
    const sevDiff = (severityOrder[a.severity] ?? 2) - (severityOrder[b.severity] ?? 2);
    if (sevDiff !== 0) return sevDiff;
    return a.id.localeCompare(b.id);
  });

  return alerts;
}
