import * as api from './api.js';
import {
  renderCacheBreakdownSvg,
  renderDailyTokensSvg,
  renderGroupComparisonSvg,
  renderModelBreakdownSvg,
} from './charts.js';
import {
  escapeHtml,
  formatDuration,
  formatExactTokens,
  formatGroupComparisonMarkdown,
  formatPctChange,
  formatPercent,
  formatSignedDelta,
  formatTimestamp,
  formatTokens,
  formatUsd,
} from './formatters.js';

const state = {
  activeView: 'overview',
  analytics: null,
  sessions: [],
  allSessions: [],
  alerts: [],
  budgets: { globalMaxTokens: null, globalMaxCostUsd: null, perModel: {} },
  selectedSessionId: null,
  filters: {
    search: '',
    model: 'all',
    minTokens: '',
    sort: 'startedAt',
    order: 'desc',
  },
  compare: {
    initialized: false,
    groupAIds: new Set(),
    groupBIds: new Set(),
    result: null,
  },
};

const els = {
  sseStatus: document.getElementById('sse-status'),
  sseStatusText: document.getElementById('sse-status-text'),
  btnReindex: document.getElementById('btn-reindex'),
  btnExportCsv: document.getElementById('btn-export-csv'),
  btnExportJson: document.getElementById('btn-export-json'),
  btnExportMd: document.getElementById('btn-export-md'),
  tabOverview: document.getElementById('tab-overview'),
  tabCompare: document.getElementById('tab-compare'),
  viewOverview: document.getElementById('view-overview'),
  viewCompare: document.getElementById('view-compare'),
  compareGroupAName: document.getElementById('compare-group-a-name'),
  compareGroupBName: document.getElementById('compare-group-b-name'),
  compareGroupACount: document.getElementById('compare-group-a-count'),
  compareGroupBCount: document.getElementById('compare-group-b-count'),
  compareGroupAList: document.getElementById('compare-group-a-list'),
  compareGroupBList: document.getElementById('compare-group-b-list'),
  btnGroupAHalf: document.getElementById('btn-group-a-half'),
  btnGroupAClear: document.getElementById('btn-group-a-clear'),
  btnGroupBHalf: document.getElementById('btn-group-b-half'),
  btnGroupBClear: document.getElementById('btn-group-b-clear'),
  btnRunCompare: document.getElementById('btn-run-compare'),
  btnSwapGroups: document.getElementById('btn-swap-groups'),
  btnDownloadCompareMd: document.getElementById('btn-download-compare-md'),
  compareResults: document.getElementById('compare-results'),
  compareDeltaBadges: document.getElementById('compare-delta-badges'),
  chartCompareTokens: document.getElementById('chart-compare-tokens'),
  compareSummaryMeta: document.getElementById('compare-summary-meta'),
  compareTableWrap: document.getElementById('compare-table-wrap'),
  kpiTotalTokens: document.getElementById('kpi-total-tokens'),
  kpiTokensSub: document.getElementById('kpi-tokens-sub'),
  kpiTotalCost: document.getElementById('kpi-total-cost'),
  kpiCostSub: document.getElementById('kpi-cost-sub'),
  kpiCacheRate: document.getElementById('kpi-cache-rate'),
  kpiCacheSub: document.getElementById('kpi-cache-sub'),
  kpiSessions: document.getElementById('kpi-sessions'),
  kpiSessionsSub: document.getElementById('kpi-sessions-sub'),
  kpiAlertsCard: document.getElementById('kpi-alerts-card'),
  kpiAlertsCount: document.getElementById('kpi-alerts-count'),
  kpiAlertsSub: document.getElementById('kpi-alerts-sub'),
  chartByDay: document.getElementById('chart-by-day'),
  chartByModel: document.getElementById('chart-by-model'),
  chartCache: document.getElementById('chart-cache'),
  sessionsCountMeta: document.getElementById('sessions-count-meta'),
  sessionsTbody: document.getElementById('sessions-tbody'),
  filterSearch: document.getElementById('filter-search'),
  filterModel: document.getElementById('filter-model'),
  filterMinTokens: document.getElementById('filter-min-tokens'),
  filterSort: document.getElementById('filter-sort'),
  btnSortOrder: document.getElementById('btn-sort-order'),
  alertsBadge: document.getElementById('alerts-badge'),
  alertsList: document.getElementById('alerts-list'),
  budgetForm: document.getElementById('budget-form'),
  budgetGlobalTokens: document.getElementById('budget-global-tokens'),
  budgetGlobalCost: document.getElementById('budget-global-cost'),
  perModelBudgets: document.getElementById('per-model-budgets'),
  btnAddModelBudget: document.getElementById('btn-add-model-budget'),
  btnClearBudgets: document.getElementById('btn-clear-budgets'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  sessionDrawer: document.getElementById('session-drawer'),
  drawerTitle: document.getElementById('drawer-title'),
  drawerMeta: document.getElementById('drawer-meta'),
  drawerSteps: document.getElementById('drawer-steps'),
  btnCloseDrawer: document.getElementById('btn-close-drawer'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3000);
}

function updateExportLinks() {
  const qs = new URLSearchParams();
  if (state.filters.model && state.filters.model !== 'all') qs.set('model', state.filters.model);
  if (state.filters.minTokens) qs.set('minTokens', state.filters.minTokens);
  if (state.filters.search) qs.set('search', state.filters.search);
  qs.set('sort', state.filters.sort);
  qs.set('order', state.filters.order);

  const csvParams = new URLSearchParams(qs);
  csvParams.set('format', 'csv');
  els.btnExportCsv.href = `/api/export?${csvParams.toString()}`;

  const jsonParams = new URLSearchParams(qs);
  jsonParams.set('format', 'json');
  els.btnExportJson.href = `/api/export?${jsonParams.toString()}`;

  const mdParams = new URLSearchParams(qs);
  mdParams.set('format', 'md');
  els.btnExportMd.href = `/api/export?${mdParams.toString()}`;
}

function setActiveView(view) {
  state.activeView = view === 'compare' ? 'compare' : 'overview';
  const isCompare = state.activeView === 'compare';
  els.viewOverview.classList.toggle('hidden', isCompare);
  els.viewCompare.classList.toggle('hidden', !isCompare);
  els.tabOverview.classList.toggle('active', !isCompare);
  els.tabCompare.classList.toggle('active', isCompare);
  els.tabOverview.setAttribute('aria-pressed', String(!isCompare));
  els.tabCompare.setAttribute('aria-pressed', String(isCompare));
}

function renderCompareChecklists() {
  const sessions = state.allSessions;
  if (!state.compare.initialized && sessions.length > 0) {
    const mid = Math.max(1, Math.ceil(sessions.length / 2));
    state.compare.groupAIds = new Set(sessions.slice(0, mid).map((s) => s.id));
    state.compare.groupBIds = new Set(sessions.slice(mid).map((s) => s.id));
    state.compare.initialized = true;
  }

  const renderList = (container, selectedSet, groupKey) => {
    if (sessions.length === 0) {
      container.innerHTML = '<p class="muted">No indexed sessions available.</p>';
      return;
    }
    container.innerHTML = sessions
      .map((s) => {
        const checked = selectedSet.has(s.id) ? 'checked' : '';
        return `
          <label class="session-check-row">
            <span class="session-check-left">
              <input type="checkbox" data-group="${groupKey}" value="${escapeHtml(s.id)}" ${checked} />
              <strong>${escapeHtml(s.id)}</strong>
              <span class="chip">${escapeHtml(s.model)}</span>
            </span>
            <span class="session-check-meta">${formatTokens(s.totalTokens)} · ${formatUsd(s.costUsd)}</span>
          </label>
        `;
      })
      .join('');
  };

  renderList(els.compareGroupAList, state.compare.groupAIds, 'A');
  renderList(els.compareGroupBList, state.compare.groupBIds, 'B');
  els.compareGroupACount.textContent = `${state.compare.groupAIds.size} selected`;
  els.compareGroupBCount.textContent = `${state.compare.groupBIds.size} selected`;
}

function getDeltaTone(diff, higherIsBetter = false) {
  const num = Number(diff) || 0;
  if (num === 0) return 'delta-neutral';
  if (higherIsBetter) {
    return num > 0 ? 'delta-good' : 'delta-bad';
  }
  return num < 0 ? 'delta-good' : 'delta-bad';
}

function renderComparisonResult(result) {
  state.compare.result = result;
  els.btnDownloadCompareMd.disabled = !result;
  if (!result) {
    els.compareResults.classList.add('hidden');
    return;
  }

  els.compareResults.classList.remove('hidden');
  const [groupA, groupB] = result.groups;
  const d = result.deltas;

  const badgeCards = [
    {
      label: 'Total Tokens Delta',
      value: formatSignedDelta(d.total_tokens.diff, 'tokens'),
      pct: formatPctChange(d.total_tokens.pct_change),
      tone: getDeltaTone(d.total_tokens.diff, false),
      sub: `${formatTokens(groupA.total_tokens)} → ${formatTokens(groupB.total_tokens)}`,
    },
    {
      label: 'Cost Delta (USD)',
      value: formatSignedDelta(d.cost_usd.diff, 'usd'),
      pct: formatPctChange(d.cost_usd.pct_change),
      tone: getDeltaTone(d.cost_usd.diff, false),
      sub: `${formatUsd(groupA.cost_usd)} → ${formatUsd(groupB.cost_usd)}`,
    },
    {
      label: 'Turns Delta',
      value: formatSignedDelta(d.turns.diff, 'int'),
      pct: formatPctChange(d.turns.pct_change),
      tone: getDeltaTone(d.turns.diff, false),
      sub: `${groupA.turns} → ${groupB.turns} turns`,
    },
    {
      label: 'Cache Hit Ratio Delta',
      value: formatSignedDelta(d.cache_hit_ratio.diff, 'rate'),
      pct: formatPctChange(d.cache_hit_ratio.pct_change),
      tone: getDeltaTone(d.cache_hit_ratio.diff, true),
      sub: `${formatPercent(groupA.cache_hit_ratio)} → ${formatPercent(groupB.cache_hit_ratio)}`,
    },
  ];

  els.compareDeltaBadges.innerHTML = badgeCards
    .map(
      (card) => `
      <article class="delta-badge-card">
        <div class="delta-badge-top">
          <span class="kpi-label">${escapeHtml(card.label)}</span>
          <span class="delta-pill ${card.tone}">${escapeHtml(card.pct)}</span>
        </div>
        <strong class="kpi-value">${escapeHtml(card.value)}</strong>
        <span class="kpi-sub">${escapeHtml(card.sub)}</span>
      </article>
    `,
    )
    .join('');

  els.chartCompareTokens.innerHTML = renderGroupComparisonSvg(result.groups);
  els.compareSummaryMeta.textContent = `${groupB.name} vs ${groupA.name}`;

  const rows = [
    ['Sessions', groupA.sessions_count, groupB.sessions_count, formatSignedDelta(d.sessions_count.diff, 'int'), formatPctChange(d.sessions_count.pct_change), 'delta-neutral'],
    ['Turns', groupA.turns, groupB.turns, formatSignedDelta(d.turns.diff, 'int'), formatPctChange(d.turns.pct_change), getDeltaTone(d.turns.diff, false)],
    ['Input Tokens', formatExactTokens(groupA.input_tokens), formatExactTokens(groupB.input_tokens), formatSignedDelta(d.input_tokens.diff, 'int'), formatPctChange(d.input_tokens.pct_change), getDeltaTone(d.input_tokens.diff, false)],
    ['Cache Read Tokens', formatExactTokens(groupA.cache_read_tokens), formatExactTokens(groupB.cache_read_tokens), formatSignedDelta(d.cache_read_tokens.diff, 'int'), formatPctChange(d.cache_read_tokens.pct_change), getDeltaTone(d.cache_read_tokens.diff, true)],
    ['Output Tokens', formatExactTokens(groupA.output_tokens), formatExactTokens(groupB.output_tokens), formatSignedDelta(d.output_tokens.diff, 'int'), formatPctChange(d.output_tokens.pct_change), getDeltaTone(d.output_tokens.diff, false)],
    ['Total Tokens', formatExactTokens(groupA.total_tokens), formatExactTokens(groupB.total_tokens), formatSignedDelta(d.total_tokens.diff, 'int'), formatPctChange(d.total_tokens.pct_change), getDeltaTone(d.total_tokens.diff, false)],
    ['Cost (USD)', formatUsd(groupA.cost_usd), formatUsd(groupB.cost_usd), formatSignedDelta(d.cost_usd.diff, 'usd'), formatPctChange(d.cost_usd.pct_change), getDeltaTone(d.cost_usd.diff, false)],
    ['Cache Hit Ratio', formatPercent(groupA.cache_hit_ratio), formatPercent(groupB.cache_hit_ratio), formatSignedDelta(d.cache_hit_ratio.diff, 'rate'), formatPctChange(d.cache_hit_ratio.pct_change), getDeltaTone(d.cache_hit_ratio.diff, true)],
  ];

  els.compareTableWrap.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Metric</th>
          <th class="num">${escapeHtml(groupA.name)}</th>
          <th class="num">${escapeHtml(groupB.name)}</th>
          <th class="num">Diff</th>
          <th class="num">% Change</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            ([label, valA, valB, diffText, pctText, tone]) => `
          <tr>
            <td><strong>${escapeHtml(label)}</strong></td>
            <td class="num">${escapeHtml(valA)}</td>
            <td class="num">${escapeHtml(valB)}</td>
            <td class="num">${escapeHtml(diffText)}</td>
            <td class="num"><span class="delta-pill ${tone}">${escapeHtml(pctText)}</span></td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function runGroupComparison() {
  const nameA = els.compareGroupAName.value.trim() || 'Group A';
  const nameB = els.compareGroupBName.value.trim() || 'Group B';
  els.btnRunCompare.disabled = true;
  try {
    const result = await api.compareGroups([
      { name: nameA, sessionIds: Array.from(state.compare.groupAIds) },
      { name: nameB, sessionIds: Array.from(state.compare.groupBIds) },
    ]);
    renderComparisonResult(result);
    showToast(`Compared ${nameB} vs ${nameA}.`);
  } catch (err) {
    showToast(`Comparison failed: ${err.message}`);
  } finally {
    els.btnRunCompare.disabled = false;
  }
}

function downloadComparisonMarkdown() {
  if (!state.compare.result) return;
  const md = formatGroupComparisonMarkdown(state.compare.result);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ab-group-comparison.md';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderKpis() {
  const t = state.analytics?.totals;
  if (!t) return;

  els.kpiTotalTokens.textContent = formatTokens(t.totalTokens);
  els.kpiTokensSub.textContent = `In ${formatTokens(t.inputTokens)} · Cache ${formatTokens(t.cacheReadTokens)} · Out ${formatTokens(t.outputTokens)}`;
  els.kpiTotalCost.textContent = formatUsd(t.costUsd);
  els.kpiCostSub.textContent = `Avg ${formatUsd(t.avgCostPerSessionUsd)} / session`;
  els.kpiCacheRate.textContent = formatPercent(t.cacheHitRate);
  els.kpiCacheSub.textContent = `Saved ${formatUsd(t.cacheSavingsUsd)} via cache`;
  els.kpiSessions.textContent = `${t.sessions} / ${t.turns}`;
  els.kpiSessionsSub.textContent = `${t.toolCalls} tool calls · ${t.corruptedLines} skipped lines`;

  const alertCount = state.alerts.length;
  els.kpiAlertsCount.textContent = String(alertCount);
  els.kpiAlertsSub.textContent = alertCount > 0 ? 'Budget thresholds exceeded' : 'Within configured limits';
  els.kpiAlertsCard.classList.toggle('has-alerts', alertCount > 0);
}

function renderCharts() {
  if (!state.analytics) return;
  els.chartByDay.innerHTML = renderDailyTokensSvg(state.analytics.by_day);
  els.chartByModel.innerHTML = renderModelBreakdownSvg(state.analytics.by_model);
  els.chartCache.innerHTML = renderCacheBreakdownSvg(state.analytics.cache_distribution);
}

function populateModelFilter() {
  const current = state.filters.model;
  const models = (state.analytics?.by_model || []).map((m) => m.model);
  const options = ['<option value="all">All models</option>'];
  for (const model of models) {
    options.push(
      `<option value="${escapeHtml(model)}" ${model === current ? 'selected' : ''}>${escapeHtml(model)}</option>`,
    );
  }
  els.filterModel.innerHTML = options.join('');
}

function renderSessionsTable() {
  els.sessionsCountMeta.textContent = `Showing ${state.sessions.length} session(s) · Click a row to inspect turns`;
  if (state.sessions.length === 0) {
    els.sessionsTbody.innerHTML =
      '<tr><td colspan="11" class="empty-cell">No sessions match the current filters.</td></tr>';
    return;
  }

  els.sessionsTbody.innerHTML = state.sessions
    .map((s) => {
      const modelChips = (s.models.length > 0 ? s.models : [s.model])
        .map((m) => `<span class="chip">${escapeHtml(m)}</span>`)
        .join('');
      const warnChip =
        s.corruptedLines > 0
          ? `<span class="chip chip-warn" title="Skipped corrupted JSONL lines">${s.corruptedLines} bad</span>`
          : '';
      const selectedClass = s.id === state.selectedSessionId ? 'selected' : '';
      return `
        <tr data-session-id="${escapeHtml(s.id)}" class="${selectedClass}">
          <td><strong>${escapeHtml(s.id)}</strong> ${warnChip}</td>
          <td class="prompt-cell" title="${escapeHtml(s.promptPreview)}">${escapeHtml(s.promptPreview || '(empty transcript)')}</td>
          <td>${modelChips}</td>
          <td class="num">${s.turnCount}</td>
          <td class="num">${formatExactTokens(s.inputTokens)}</td>
          <td class="num">${formatExactTokens(s.cacheReadTokens)}</td>
          <td class="num">${formatExactTokens(s.outputTokens)}</td>
          <td class="num"><strong>${formatExactTokens(s.totalTokens)}</strong></td>
          <td class="num">${formatPercent(s.cacheHitRate)}</td>
          <td class="num">${formatUsd(s.costUsd)}</td>
          <td>${escapeHtml(formatTimestamp(s.startedAt))}</td>
        </tr>
      `;
    })
    .join('');
}

function renderAlerts() {
  const count = state.alerts.length;
  els.alertsBadge.textContent = `${count} Active`;
  els.alertsBadge.className = `badge ${count > 0 ? 'badge-alert' : 'badge-ok'}`;

  if (count === 0) {
    els.alertsList.innerHTML =
      '<p class="muted">All token and USD cost metrics are within configured budgets.</p>';
    return;
  }

  els.alertsList.innerHTML = state.alerts
    .map(
      (alert) => `
      <div class="alert-item severity-${escapeHtml(alert.severity)}">
        <div class="alert-head">
          <span>${escapeHtml(alert.scope.toUpperCase())}${alert.model ? ` · ${escapeHtml(alert.model)}` : ''} · ${escapeHtml(alert.metric)}</span>
          <span>${escapeHtml(alert.severity.toUpperCase())} (${Math.round((alert.ratio || 0) * 100)}%)</span>
        </div>
        <p class="alert-msg">${escapeHtml(alert.message)}</p>
      </div>
    `,
    )
    .join('');
}

function createPerModelRow(model = '', maxTokens = '', maxCostUsd = '') {
  const row = document.createElement('div');
  row.className = 'per-model-row';
  row.innerHTML = `
    <input class="input pm-model" type="text" placeholder="Model name" value="${escapeHtml(model)}" />
    <input class="input pm-tokens" type="number" min="0" step="1000" placeholder="Max tokens" value="${maxTokens ?? ''}" />
    <input class="input pm-cost" type="number" min="0" step="0.01" placeholder="Max USD" value="${maxCostUsd ?? ''}" />
    <button class="btn btn-ghost btn-xs pm-remove" type="button" title="Remove row">✕</button>
  `;
  row.querySelector('.pm-remove').addEventListener('click', () => row.remove());
  return row;
}

function renderBudgetForm() {
  els.budgetGlobalTokens.value = state.budgets.globalMaxTokens ?? '';
  els.budgetGlobalCost.value = state.budgets.globalMaxCostUsd ?? '';

  els.perModelBudgets.innerHTML = '';
  const knownModels = new Set(Object.keys(state.budgets.perModel || {}));
  for (const m of state.analytics?.by_model || []) {
    knownModels.add(m.model);
  }

  for (const model of knownModels) {
    const cfg = state.budgets.perModel?.[model] || {};
    els.perModelBudgets.appendChild(
      createPerModelRow(model, cfg.maxTokens ?? '', cfg.maxCostUsd ?? ''),
    );
  }
}

function openDrawer() {
  els.drawerBackdrop.classList.remove('hidden');
  els.sessionDrawer.classList.remove('hidden');
}

function closeDrawer() {
  state.selectedSessionId = null;
  els.drawerBackdrop.classList.add('hidden');
  els.sessionDrawer.classList.add('hidden');
  renderSessionsTable();
}

async function loadSessionDrawer(sessionId) {
  state.selectedSessionId = sessionId;
  renderSessionsTable();
  openDrawer();
  els.drawerTitle.textContent = sessionId;
  els.drawerMeta.innerHTML = '<span class="muted">Loading steps...</span>';
  els.drawerSteps.innerHTML = '';

  try {
    const { session } = await api.getSessionDetail(sessionId);
    els.drawerMeta.innerHTML = `
      <div class="meta-stat"><span>Total Tokens</span><strong>${formatExactTokens(session.totalTokens)}</strong></div>
      <div class="meta-stat"><span>Estimated Cost</span><strong>${formatUsd(session.costUsd)}</strong></div>
      <div class="meta-stat"><span>Cache Hit Rate</span><strong>${formatPercent(session.cacheHitRate)}</strong></div>
      <div class="meta-stat"><span>Duration</span><strong>${formatDuration(session.durationMs)}</strong></div>
      <div class="meta-stat"><span>Steps / Turns</span><strong>${session.stepCount} / ${session.turnCount}</strong></div>
      <div class="meta-stat"><span>Corrupted / Truncated</span><strong>${session.corruptedLines} / ${session.truncatedSteps}</strong></div>
    `;

    if (!session.steps || session.steps.length === 0) {
      els.drawerSteps.innerHTML = '<p class="muted">This transcript contains no parsed steps.</p>';
      return;
    }

    els.drawerSteps.innerHTML = session.steps
      .map((step) => {
        const cardClass =
          step.type === 'PLANNER_RESPONSE'
            ? 'step-turn'
            : step.type === 'USER_INPUT'
              ? 'step-user'
              : '';
        const modelChip = step.model ? `<span class="chip">${escapeHtml(step.model)}</span>` : '';
        const truncChip =
          step.truncatedFields?.length > 0
            ? `<span class="chip chip-warn">truncated: ${escapeHtml(step.truncatedFields.join(', '))}</span>`
            : '';
        const toolChips = (step.toolCalls || [])
          .map((tc) => `<span class="chip chip-tool">${escapeHtml(tc.name)}</span>`)
          .join('');
        const metricsHtml =
          step.totalTokens > 0
            ? `
              <div class="step-metrics">
                <span>In: ${formatExactTokens(step.inputTokens)}</span>
                <span>Cache: ${formatExactTokens(step.cacheReadTokens)} (${formatPercent(step.cacheHitRate)})</span>
                <span>Out: ${formatExactTokens(step.outputTokens)}</span>
                <span>Cost: ${formatUsd(step.costUsd)}</span>
              </div>
            `
            : '';
        const contentHtml = step.content
          ? `<p class="step-content">${escapeHtml(step.content)}</p>`
          : '';
        return `
          <article class="step-card ${cardClass}">
            <div class="step-head">
              <div>
                <strong>#${step.stepIndex} ${escapeHtml(step.type)}</strong>
                ${modelChip} ${truncChip}
              </div>
              <span class="panel-meta">${escapeHtml(formatTimestamp(step.createdAt))}</span>
            </div>
            ${toolChips ? `<div>${toolChips}</div>` : ''}
            ${metricsHtml}
            ${contentHtml}
          </article>
        `;
      })
      .join('');
  } catch (err) {
    els.drawerSteps.innerHTML = `<p class="muted">Failed to load session: ${escapeHtml(err.message)}</p>`;
  }
}

async function refreshSessions() {
  const { sessions } = await api.getSessions(state.filters);
  state.sessions = sessions;
  renderSessionsTable();
  updateExportLinks();
}

async function refreshAll({ reloadBudgetsForm = false } = {}) {
  const [analytics, sessionsRes, allSessionsRes, alertsRes, budgets] = await Promise.all([
    api.getAnalytics(),
    api.getSessions(state.filters),
    api.getSessions({ sort: 'id', order: 'asc' }),
    api.getAlerts(),
    api.getBudgets(),
  ]);

  state.analytics = analytics;
  state.sessions = sessionsRes.sessions;
  state.allSessions = allSessionsRes.sessions;
  state.alerts = alertsRes.alerts;
  state.budgets = budgets;

  renderKpis();
  renderCharts();
  populateModelFilter();
  renderSessionsTable();
  renderAlerts();
  renderCompareChecklists();
  updateExportLinks();
  if (reloadBudgetsForm) {
    renderBudgetForm();
  }
  if (state.selectedSessionId) {
    await loadSessionDrawer(state.selectedSessionId);
  }
}

function wireControls() {
  let searchDebounce = null;
  els.filterSearch.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      state.filters.search = els.filterSearch.value.trim();
      refreshSessions();
    }, 150);
  });

  els.filterModel.addEventListener('change', () => {
    state.filters.model = els.filterModel.value;
    refreshSessions();
  });

  els.filterMinTokens.addEventListener('input', () => {
    state.filters.minTokens = els.filterMinTokens.value;
    refreshSessions();
  });

  els.filterSort.addEventListener('change', () => {
    state.filters.sort = els.filterSort.value;
    refreshSessions();
  });

  els.btnSortOrder.addEventListener('click', () => {
    state.filters.order = state.filters.order === 'desc' ? 'asc' : 'desc';
    els.btnSortOrder.dataset.order = state.filters.order;
    els.btnSortOrder.textContent = state.filters.order === 'desc' ? 'Desc ↓' : 'Asc ↑';
    refreshSessions();
  });

  document.querySelectorAll('.data-table th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const sortKey = th.dataset.sort;
      if (state.filters.sort === sortKey) {
        state.filters.order = state.filters.order === 'desc' ? 'asc' : 'desc';
      } else {
        state.filters.sort = sortKey;
        state.filters.order = 'desc';
      }
      els.filterSort.value = state.filters.sort;
      els.btnSortOrder.textContent = state.filters.order === 'desc' ? 'Desc ↓' : 'Asc ↑';
      refreshSessions();
    });
  });

  els.sessionsTbody.addEventListener('click', (event) => {
    const tr = event.target.closest('tr[data-session-id]');
    if (!tr) return;
    loadSessionDrawer(tr.dataset.sessionId);
  });

  els.btnCloseDrawer.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.selectedSessionId) {
      closeDrawer();
    }
  });

  els.btnReindex.addEventListener('click', async () => {
    els.btnReindex.disabled = true;
    try {
      const res = await api.triggerReindex();
      showToast(`Reindexed ${res.indexed} sessions (${res.updated} updated, ${res.cached} cached)`);
      await refreshAll();
    } catch (err) {
      showToast(`Reindex failed: ${err.message}`);
    } finally {
      els.btnReindex.disabled = false;
    }
  });

  els.btnAddModelBudget.addEventListener('click', () => {
    els.perModelBudgets.appendChild(createPerModelRow());
  });

  els.btnClearBudgets.addEventListener('click', async () => {
    try {
      await api.saveBudgets({ globalMaxTokens: null, globalMaxCostUsd: null, perModel: {} });
      showToast('Cleared all budget limits.');
      await refreshAll({ reloadBudgetsForm: true });
    } catch (err) {
      showToast(`Failed to clear budgets: ${err.message}`);
    }
  });

  els.budgetForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const parseVal = (raw) => (String(raw).trim() === '' ? null : Number(raw));
    const perModel = {};
    els.perModelBudgets.querySelectorAll('.per-model-row').forEach((row) => {
      const model = row.querySelector('.pm-model').value.trim();
      if (!model) return;
      const maxTokens = parseVal(row.querySelector('.pm-tokens').value);
      const maxCostUsd = parseVal(row.querySelector('.pm-cost').value);
      if (maxTokens !== null || maxCostUsd !== null) {
        perModel[model] = { maxTokens, maxCostUsd };
      }
    });

    const payload = {
      globalMaxTokens: parseVal(els.budgetGlobalTokens.value),
      globalMaxCostUsd: parseVal(els.budgetGlobalCost.value),
      perModel,
    };

    try {
      await api.saveBudgets(payload);
      showToast('Saved budget configuration.');
      await refreshAll({ reloadBudgetsForm: true });
    } catch (err) {
      showToast(`Budget save failed: ${err.message}`);
    }
  });

  // View tabs
  els.tabOverview.addEventListener('click', () => setActiveView('overview'));
  els.tabCompare.addEventListener('click', () => setActiveView('compare'));

  // A/B Comparison controls
  const onChecklistChange = (event) => {
    const cb = event.target.closest('input[type="checkbox"][data-group]');
    if (!cb) return;
    const targetSet =
      cb.dataset.group === 'A' ? state.compare.groupAIds : state.compare.groupBIds;
    if (cb.checked) {
      targetSet.add(cb.value);
    } else {
      targetSet.delete(cb.value);
    }
    els.compareGroupACount.textContent = `${state.compare.groupAIds.size} selected`;
    els.compareGroupBCount.textContent = `${state.compare.groupBIds.size} selected`;
  };
  els.compareGroupAList.addEventListener('change', onChecklistChange);
  els.compareGroupBList.addEventListener('change', onChecklistChange);

  els.btnGroupAHalf.addEventListener('click', () => {
    const mid = Math.max(1, Math.ceil(state.allSessions.length / 2));
    state.compare.groupAIds = new Set(state.allSessions.slice(0, mid).map((s) => s.id));
    renderCompareChecklists();
  });
  els.btnGroupAClear.addEventListener('click', () => {
    state.compare.groupAIds.clear();
    renderCompareChecklists();
  });
  els.btnGroupBHalf.addEventListener('click', () => {
    const mid = Math.max(1, Math.ceil(state.allSessions.length / 2));
    state.compare.groupBIds = new Set(state.allSessions.slice(mid).map((s) => s.id));
    renderCompareChecklists();
  });
  els.btnGroupBClear.addEventListener('click', () => {
    state.compare.groupBIds.clear();
    renderCompareChecklists();
  });

  els.btnSwapGroups.addEventListener('click', () => {
    const tmpName = els.compareGroupAName.value;
    els.compareGroupAName.value = els.compareGroupBName.value;
    els.compareGroupBName.value = tmpName;
    const tmpIds = state.compare.groupAIds;
    state.compare.groupAIds = state.compare.groupBIds;
    state.compare.groupBIds = tmpIds;
    renderCompareChecklists();
  });

  els.btnRunCompare.addEventListener('click', runGroupComparison);
  els.btnDownloadCompareMd.addEventListener('click', downloadComparisonMarkdown);
}

function wireSse() {
  api.subscribeEvents({
    onConnected(data) {
      els.sseStatus.className = 'status-pill status-connected';
      els.sseStatusText.textContent = `Live SSE · ${data.sessions ?? 0} sessions`;
    },
    async onReindex(data) {
      showToast(`Live update: ${data.indexed} sessions indexed`);
      await refreshAll();
    },
    async onBudgets() {
      await refreshAll({ reloadBudgetsForm: true });
    },
    onError() {
      els.sseStatus.className = 'status-pill status-error';
      els.sseStatusText.textContent = 'SSE reconnecting...';
    },
  });
}

async function boot() {
  wireControls();
  await refreshAll({ reloadBudgetsForm: true });
  wireSse();
}

boot().catch((err) => {
  showToast(`Studio init error: ${err.message}`);
});
