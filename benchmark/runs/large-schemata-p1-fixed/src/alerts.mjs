import { roundUsd } from './pricing.mjs';

export const DEFAULT_BUDGETS = Object.freeze({
  globalMaxTokens: 1_000_000,
  globalMaxCostUsd: 5.0,
  perModel: Object.freeze({})
});

function parseOptionalLimit(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

export function normalizeBudgets(input = {}) {
  const src = input && typeof input === 'object' && input.budgets && typeof input.budgets === 'object'
    ? input.budgets
    : (input && typeof input === 'object' ? input : {});

  const globalMaxTokens = Object.prototype.hasOwnProperty.call(src, 'globalMaxTokens')
    ? parseOptionalLimit(src.globalMaxTokens)
    : DEFAULT_BUDGETS.globalMaxTokens;

  const globalMaxCostUsd = Object.prototype.hasOwnProperty.call(src, 'globalMaxCostUsd')
    ? parseOptionalLimit(src.globalMaxCostUsd)
    : DEFAULT_BUDGETS.globalMaxCostUsd;

  const perModel = {};
  if (src.perModel && typeof src.perModel === 'object' && !Array.isArray(src.perModel)) {
    for (const [modelName, rule] of Object.entries(src.perModel)) {
      const key = String(modelName || '').trim();
      if (!key) continue;
      if (typeof rule === 'number' || typeof rule === 'string') {
        const maxTokens = parseOptionalLimit(rule);
        if (maxTokens !== null) {
          perModel[key] = { maxTokens, maxCostUsd: null };
        }
      } else if (rule && typeof rule === 'object') {
        const maxTokens = parseOptionalLimit(rule.maxTokens);
        const maxCostUsd = parseOptionalLimit(rule.maxCostUsd);
        if (maxTokens !== null || maxCostUsd !== null) {
          perModel[key] = { maxTokens, maxCostUsd };
        }
      }
    }
  }

  return {
    globalMaxTokens,
    globalMaxCostUsd,
    perModel
  };
}

function buildAlert({ id, scope, metric, model = null, actual, limit, unit }) {
  const ratio = limit > 0 ? Math.round((actual / limit) * 10_000) / 10_000 : 0;
  if (ratio < 0.8) return null;
  const severity = actual >= limit ? 'critical' : 'warning';
  const pct = Math.round(ratio * 100);
  const label = scope === 'global' ? 'Global' : `Model ${model}`;
  const actualText = unit === 'USD' ? `$${roundUsd(actual).toFixed(4)}` : `${Math.round(actual).toLocaleString('en-US')} tokens`;
  const limitText = unit === 'USD' ? `$${roundUsd(limit).toFixed(4)}` : `${Math.round(limit).toLocaleString('en-US')} tokens`;
  const verb = severity === 'critical' ? 'exceeded' : 'approaching';

  return {
    id,
    severity,
    scope,
    metric,
    model,
    actual: unit === 'USD' ? roundUsd(actual) : Math.round(actual),
    limit: unit === 'USD' ? roundUsd(limit) : Math.round(limit),
    ratio,
    message: `${label} ${metric} budget ${verb} (${pct}%): ${actualText} / ${limitText}`
  };
}

/**
 * Evaluates current analytics against configured budgets.
 */
export function evaluateAlerts(analytics, budgetsInput) {
  const budgets = normalizeBudgets(budgetsInput);
  const alerts = [];

  const totals = analytics?.totals || { total_tokens: 0, estimated_cost_usd: 0 };
  const byModel = Array.isArray(analytics?.by_model) ? analytics.by_model : [];

  if (budgets.globalMaxTokens !== null) {
    const alert = buildAlert({
      id: 'global:tokens',
      scope: 'global',
      metric: 'tokens',
      actual: totals.total_tokens || 0,
      limit: budgets.globalMaxTokens,
      unit: 'tokens'
    });
    if (alert) alerts.push(alert);
  }

  if (budgets.globalMaxCostUsd !== null) {
    const alert = buildAlert({
      id: 'global:cost_usd',
      scope: 'global',
      metric: 'cost_usd',
      actual: totals.estimated_cost_usd || 0,
      limit: budgets.globalMaxCostUsd,
      unit: 'USD'
    });
    if (alert) alerts.push(alert);
  }

  const byModelMap = new Map(byModel.map((row) => [row.model, row]));

  for (const [modelName, rule] of Object.entries(budgets.perModel)) {
    const stats = byModelMap.get(modelName) || {
      model: modelName,
      total_tokens: 0,
      estimated_cost_usd: 0
    };

    if (rule.maxTokens !== null) {
      const alert = buildAlert({
        id: `model:${modelName}:tokens`,
        scope: 'model',
        metric: 'tokens',
        model: modelName,
        actual: stats.total_tokens || 0,
        limit: rule.maxTokens,
        unit: 'tokens'
      });
      if (alert) alerts.push(alert);
    }

    if (rule.maxCostUsd !== null) {
      const alert = buildAlert({
        id: `model:${modelName}:cost_usd`,
        scope: 'model',
        metric: 'cost_usd',
        model: modelName,
        actual: stats.estimated_cost_usd || 0,
        limit: rule.maxCostUsd,
        unit: 'USD'
      });
      if (alert) alerts.push(alert);
    }
  }

  // Sort critical first, then highest ratio
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === 'critical' ? -1 : 1;
    }
    return b.ratio - a.ratio;
  });

  return alerts;
}
