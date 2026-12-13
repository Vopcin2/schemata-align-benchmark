import {
  renderCacheBreakdownChart,
  renderComparisonBarChart,
  renderDailyTokenChart,
  renderModelChart,
} from './charts.mjs';
import {
  buildComparisonMarkdown,
  escapeHtml,
  formatDeltaPct,
  formatPercent,
  formatShortTimestamp,
  formatSignedPctPoints,
  formatSignedTokens,
  formatSignedUsd,
  formatTokens,
  formatUsd,
} from './formatters.mjs';

const state = {
  activeTab: 'overview',
  sort: 'startedAt',
  order: 'desc',
  model: '',
  minTokens: '',
  search: '',
  selectedSessionId: null,
  analytics: null,
  allSessions: [],
  groupAIds: new Set(),
  groupBIds: new Set(),
  compareInitialized: false,
  lastComparison: null,
};

const els = {
  sseStatus: document.getElementById('sseStatus'),
  sseStatusText: document.getElementById('sseStatusText'),
  btnReindex: document.getElementById('btnReindex'),
  kpiTotalTokens: document.getElementById('kpiTotalTokens'),
  kpiTokenSplit: document.getElementById('kpiTokenSplit'),
  kpiTotalCost: document.getElementById('kpiTotalCost'),
  kpiCacheSavings: document.getElementById('kpiCacheSavings'),
  kpiCacheRate: document.getElementById('kpiCacheRate'),
  kpiCacheDetail: document.getElementById('kpiCacheDetail'),
  kpiSessions: document.getElementById('kpiSessions'),
  kpiActivityDetail: document.getElementById('kpiActivityDetail'),
  dailyChart: document.getElementById('dailyChartContainer'),
  modelChart: document.getElementById('modelChartContainer'),
  cacheChart: document.getElementById('cacheChartContainer'),
  alertCountBadge: document.getElementById('alertCountBadge'),
  alertsList: document.getElementById('alertsList'),
  budgetForm: document.getElementById('budgetForm'),
  inputGlobalTokens: document.getElementById('inputGlobalTokens'),
  inputGlobalCost: document.getElementById('inputGlobalCost'),
  inputPerModelJson: document.getElementById('inputPerModelJson'),
  budgetSaveMsg: document.getElementById('budgetSaveMsg'),
  filterSearch: document.getElementById('filterSearch'),
  filterModel: document.getElementById('filterModel'),
  filterMinTokens: document.getElementById('filterMinTokens'),
  btnClearFilters: document.getElementById('btnClearFilters'),
  sessionsBody: document.getElementById('sessionsBody'),
  drawerBackdrop: document.getElementById('drawerBackdrop'),
  sessionDrawer: document.getElementById('sessionDrawer'),
  drawerTitle: document.getElementById('drawerTitle'),
  drawerSubtitle: document.getElementById('drawerSubtitle'),
  drawerMeta: document.getElementById('drawerMeta'),
  drawerSteps: document.getElementById('drawerSteps'),
  btnCloseDrawer: document.getElementById('btnCloseDrawer'),
  tabOverview: document.getElementById('tabOverview'),
  tabCompare: document.getElementById('tabCompare'),
  overviewView: document.getElementById('overviewView'),
  compareView: document.getElementById('compareView'),
  groupAName: document.getElementById('groupAName'),
  groupBName: document.getElementById('groupBName'),
  groupASessions: document.getElementById('groupASessions'),
  groupBSessions: document.getElementById('groupBSessions'),
  btnGroupAClear: document.getElementById('btnGroupAClear'),
  btnGroupBClear: document.getElementById('btnGroupBClear'),
  btnRunCompare: document.getElementById('btnRunCompare'),
  btnDownloadCompareMd: document.getElementById('btnDownloadCompareMd'),
  compareStatusMsg: document.getElementById('compareStatusMsg'),
  deltaTokensVal: document.getElementById('deltaTokensVal'),
  deltaTokensBadge: document.getElementById('deltaTokensBadge'),
  deltaCostVal: document.getElementById('deltaCostVal'),
  deltaCostBadge: document.getElementById('deltaCostBadge'),
  deltaTurnsVal: document.getElementById('deltaTurnsVal'),
  deltaTurnsBadge: document.getElementById('deltaTurnsBadge'),
  deltaCacheVal: document.getElementById('deltaCacheVal'),
  deltaCacheBadge: document.getElementById('deltaCacheBadge'),
  legendGroupA: document.getElementById('legendGroupA'),
  legendGroupB: document.getElementById('legendGroupB'),
  compareBarChart: document.getElementById('compareBarChartContainer'),
  comparePairHint: document.getElementById('comparePairHint'),
  thGroupA: document.getElementById('thGroupA'),
  thGroupB: document.getElementById('thGroupB'),
  compareMetricsBody: document.getElementById('compareMetricsBody'),
};

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function renderKpis(analytics) {
  const t = analytics.totals;
  els.kpiTotalTokens.textContent = formatTokens(t.totalTokens);
  els.kpiTokenSplit.textContent = `In ${formatTokens(t.inputTokens)} · Cache ${formatTokens(t.cacheReadTokens)} · Out ${formatTokens(t.outputTokens)}`;
  els.kpiTotalCost.textContent = formatUsd(t.totalCostUsd);
  els.kpiCacheSavings.textContent = `Cache savings ${formatUsd(t.cacheSavingsUsd)}`;
  els.kpiCacheRate.textContent = formatPercent(t.cacheHitRate);
  els.kpiCacheDetail.textContent = `${formatTokens(t.cacheReadTokens)} cached / ${formatTokens(t.inputTokens + t.cacheReadTokens)} prompt`;
  els.kpiSessions.textContent = String(t.sessions);
  els.kpiActivityDetail.textContent = `${t.turns} turns · ${t.toolCalls} tools · ${t.corruptedLines} bad lines`;
}

function populateModelFilter(byModel) {
  const current = state.model;
  const options = ['<option value="">All models</option>'];
  for (const m of byModel || []) {
    const selected = m.model === current ? ' selected' : '';
    options.push(`<option value="${escapeHtml(m.model)}"${selected}>${escapeHtml(m.model)}</option>`);
  }
  els.filterModel.innerHTML = options.join('');
}

function renderAlerts(alerts) {
  const list = Array.isArray(alerts) ? alerts : [];
  if (list.length === 0) {
    els.alertCountBadge.className = 'badge badge-ok';
    els.alertCountBadge.textContent = '0 Alerts';
    els.alertsList.innerHTML = '<div class="empty-state">All token and cost metrics are within configured budgets.</div>';
    return;
  }

  const hasCritical = list.some((a) => a.severity === 'critical');
  els.alertCountBadge.className = `badge ${hasCritical ? 'badge-critical' : 'badge-warning'}`;
  els.alertCountBadge.textContent = `${list.length} Alert${list.length === 1 ? '' : 's'}`;

  els.alertsList.innerHTML = list
    .map(
      (a) => `
      <div class="alert-item alert-${escapeHtml(a.severity)}">
        <div class="alert-top">
          <strong>${escapeHtml(a.id)}</strong>
          <span class="badge badge-${escapeHtml(a.severity)}">${escapeHtml(a.severity)} · ${Math.round((a.ratio || 0) * 100)}%</span>
        </div>
        <div>${escapeHtml(a.message)}</div>
      </div>
    `
    )
    .join('');
}

function populateBudgetForm(budgets) {
  els.inputGlobalTokens.value = budgets.globalMaxTokens ?? '';
  els.inputGlobalCost.value = budgets.globalMaxCostUsd ?? '';
  els.inputPerModelJson.value = JSON.stringify(budgets.perModel || {}, null, 2);
}

function renderSessionsTable(sessions) {
  document.querySelectorAll('.sessions-table th[data-sort]').forEach((th) => {
    const field = th.getAttribute('data-sort');
    th.classList.toggle('sort-active', field === state.sort);
  });

  if (!sessions || sessions.length === 0) {
    els.sessionsBody.innerHTML = '<tr><td colspan="10" class="empty-state">No sessions match current filters.</td></tr>';
    return;
  }

  els.sessionsBody.innerHTML = sessions
    .map(
      (s) => `
      <tr data-session-id="${escapeHtml(s.id)}">
        <td>
          <span class="session-id-cell">${escapeHtml(s.id)}</span>
          <span class="prompt-preview">${escapeHtml(s.prompt || '(empty transcript)')}</span>
        </td>
        <td>${escapeHtml(formatShortTimestamp(s.startedAt))}</td>
        <td><span class="badge badge-model">${escapeHtml(s.model)}</span></td>
        <td class="num">${s.turnCount}</td>
        <td class="num">${formatTokens(s.inputTokens)}</td>
        <td class="num">${formatTokens(s.cacheReadTokens)}</td>
        <td class="num">${formatTokens(s.outputTokens)}</td>
        <td class="num"><strong>${formatTokens(s.totalTokens)}</strong></td>
        <td class="num">${formatPercent(s.cacheHitRate)}</td>
        <td class="num">${formatUsd(s.totalCostUsd)}</td>
      </tr>
    `
    )
    .join('');
}

async function loadSessions() {
  const params = new URLSearchParams();
  if (state.model) params.set('model', state.model);
  if (state.minTokens) params.set('minTokens', state.minTokens);
  if (state.search) params.set('search', state.search);
  params.set('sort', state.sort);
  params.set('order', state.order);

  const data = await fetchJson(`/api/sessions?${params.toString()}`);
  renderSessionsTable(data.sessions);
}

async function loadAllDashboardData() {
  const [analytics, alertsRes, budgets, allSessionsRes] = await Promise.all([
    fetchJson('/api/analytics'),
    fetchJson('/api/alerts'),
    fetchJson('/api/budgets'),
    fetchJson('/api/sessions?sort=id&order=asc'),
  ]);

  state.analytics = analytics;
  state.allSessions = Array.isArray(allSessionsRes.sessions) ? allSessionsRes.sessions : [];
  renderKpis(analytics);
  renderDailyTokenChart(els.dailyChart, analytics.by_day);
  renderModelChart(els.modelChart, analytics.by_model);
  renderCacheBreakdownChart(els.cacheChart, analytics.cache_distribution);
  populateModelFilter(analytics.by_model);
  renderAlerts(alertsRes.alerts);
  populateBudgetForm(budgets);
  syncComparisonChecklists();

  await loadSessions();

  if (state.selectedSessionId) {
    await openSessionDrawer(state.selectedSessionId).catch(() => closeDrawer());
  }
}

function setActiveTab(tabName) {
  state.activeTab = tabName === 'compare' ? 'compare' : 'overview';
  const isCompare = state.activeTab === 'compare';
  els.overviewView.classList.toggle('hidden', isCompare);
  els.compareView.classList.toggle('hidden', !isCompare);
  els.tabOverview.classList.toggle('active', !isCompare);
  els.tabCompare.classList.toggle('active', isCompare);
  els.tabOverview.setAttribute('aria-selected', String(!isCompare));
  els.tabCompare.setAttribute('aria-selected', String(isCompare));
}

function renderSessionChecklist(container, groupKey, selectedSet) {
  if (!state.allSessions || state.allSessions.length === 0) {
    container.innerHTML = '<div class="empty-state">No sessions available.</div>';
    return;
  }

  container.innerHTML = state.allSessions
    .map((s) => {
      const checked = selectedSet.has(s.id) ? ' checked' : '';
      return `
        <label class="session-check-item">
          <span class="session-check-left">
            <input type="checkbox" data-group="${groupKey}" value="${escapeHtml(s.id)}"${checked} />
            <span class="session-id-cell">${escapeHtml(s.id)}</span>
            <span class="badge badge-model">${escapeHtml(s.model || 'unknown')}</span>
          </span>
          <span class="session-check-meta">${formatTokens(s.totalTokens)} · ${formatUsd(s.totalCostUsd)}</span>
        </label>
      `;
    })
    .join('');
}

function syncComparisonChecklists() {
  const validIds = new Set(state.allSessions.map((s) => s.id));
  for (const id of Array.from(state.groupAIds)) {
    if (!validIds.has(id)) state.groupAIds.delete(id);
  }
  for (const id of Array.from(state.groupBIds)) {
    if (!validIds.has(id)) state.groupBIds.delete(id);
  }

  if (!state.compareInitialized && state.allSessions.length > 0) {
    const mid = Math.ceil(state.allSessions.length / 2);
    state.allSessions.slice(0, mid).forEach((s) => state.groupAIds.add(s.id));
    state.allSessions.slice(mid).forEach((s) => state.groupBIds.add(s.id));
    state.compareInitialized = true;
  }

  renderSessionChecklist(els.groupASessions, 'A', state.groupAIds);
  renderSessionChecklist(els.groupBSessions, 'B', state.groupBIds);
}

function deltaBadgeClass(diff, higherIsBetter = false) {
  const n = Number(diff) || 0;
  if (n === 0) return 'badge badge-neutral';
  const improved = higherIsBetter ? n > 0 : n < 0;
  return improved ? 'badge badge-positive' : 'badge badge-negative';
}

function renderComparisonResult(comparison) {
  state.lastComparison = comparison;
  els.btnDownloadCompareMd.disabled = false;

  const [groupA, groupB] = comparison.groups;
  const d = comparison.deltas;

  els.legendGroupA.textContent = groupA.name;
  els.legendGroupB.textContent = groupB.name;
  els.thGroupA.textContent = groupA.name;
  els.thGroupB.textContent = groupB.name;
  els.comparePairHint.textContent = `${groupB.name} vs ${groupA.name}`;

  els.deltaTokensVal.textContent = formatSignedTokens(d.total_tokens?.diff);
  els.deltaTokensBadge.className = deltaBadgeClass(d.total_tokens?.diff, false);
  els.deltaTokensBadge.textContent = formatDeltaPct(d.total_tokens?.pct_change);

  els.deltaCostVal.textContent = formatSignedUsd(d.cost_usd?.diff);
  els.deltaCostBadge.className = deltaBadgeClass(d.cost_usd?.diff, false);
  els.deltaCostBadge.textContent = formatDeltaPct(d.cost_usd?.pct_change);

  const turnsDiff = Number(d.turns?.diff) || 0;
  els.deltaTurnsVal.textContent = `${turnsDiff > 0 ? '+' : ''}${turnsDiff}`;
  els.deltaTurnsBadge.className = deltaBadgeClass(turnsDiff, false);
  els.deltaTurnsBadge.textContent = formatDeltaPct(d.turns?.pct_change);

  els.deltaCacheVal.textContent = formatSignedPctPoints(d.cache_hit_ratio?.diff);
  els.deltaCacheBadge.className = deltaBadgeClass(d.cache_hit_ratio?.diff, true);
  els.deltaCacheBadge.textContent = formatDeltaPct(d.cache_hit_ratio?.pct_change);

  renderComparisonBarChart(els.compareBarChart, comparison);

  const rows = [
    {
      label: 'Sessions',
      a: String(groupA.sessions_count),
      b: String(groupB.sessions_count),
      diff: `${d.sessions_count?.diff > 0 ? '+' : ''}${d.sessions_count?.diff ?? 0}`,
      pct: d.sessions_count?.pct_change,
      higherIsBetter: false,
      rawDiff: d.sessions_count?.diff,
    },
    {
      label: 'Turns',
      a: String(groupA.turns),
      b: String(groupB.turns),
      diff: `${d.turns?.diff > 0 ? '+' : ''}${d.turns?.diff ?? 0}`,
      pct: d.turns?.pct_change,
      higherIsBetter: false,
      rawDiff: d.turns?.diff,
    },
    {
      label: 'Input Tokens',
      a: formatTokens(groupA.input_tokens),
      b: formatTokens(groupB.input_tokens),
      diff: formatSignedTokens(d.input_tokens?.diff),
      pct: d.input_tokens?.pct_change,
      higherIsBetter: false,
      rawDiff: d.input_tokens?.diff,
    },
    {
      label: 'Cache Read Tokens',
      a: formatTokens(groupA.cache_read_tokens),
      b: formatTokens(groupB.cache_read_tokens),
      diff: formatSignedTokens(d.cache_read_tokens?.diff),
      pct: d.cache_read_tokens?.pct_change,
      higherIsBetter: true,
      rawDiff: d.cache_read_tokens?.diff,
    },
    {
      label: 'Output Tokens',
      a: formatTokens(groupA.output_tokens),
      b: formatTokens(groupB.output_tokens),
      diff: formatSignedTokens(d.output_tokens?.diff),
      pct: d.output_tokens?.pct_change,
      higherIsBetter: false,
      rawDiff: d.output_tokens?.diff,
    },
    {
      label: 'Total Tokens',
      a: formatTokens(groupA.total_tokens),
      b: formatTokens(groupB.total_tokens),
      diff: formatSignedTokens(d.total_tokens?.diff),
      pct: d.total_tokens?.pct_change,
      higherIsBetter: false,
      rawDiff: d.total_tokens?.diff,
    },
    {
      label: 'Cost (USD)',
      a: formatUsd(groupA.cost_usd),
      b: formatUsd(groupB.cost_usd),
      diff: formatSignedUsd(d.cost_usd?.diff),
      pct: d.cost_usd?.pct_change,
      higherIsBetter: false,
      rawDiff: d.cost_usd?.diff,
    },
    {
      label: 'Cache Hit Ratio',
      a: formatPercent(groupA.cache_hit_ratio),
      b: formatPercent(groupB.cache_hit_ratio),
      diff: formatSignedPctPoints(d.cache_hit_ratio?.diff),
      pct: d.cache_hit_ratio?.pct_change,
      higherIsBetter: true,
      rawDiff: d.cache_hit_ratio?.diff,
    },
  ];

  els.compareMetricsBody.innerHTML = rows
    .map(
      (r) => `
      <tr>
        <td><strong>${escapeHtml(r.label)}</strong></td>
        <td class="num">${escapeHtml(r.a)}</td>
        <td class="num">${escapeHtml(r.b)}</td>
        <td class="num">${escapeHtml(r.diff)}</td>
        <td class="num"><span class="${deltaBadgeClass(r.rawDiff, r.higherIsBetter)}">${escapeHtml(formatDeltaPct(r.pct))}</span></td>
      </tr>
    `
    )
    .join('');
}

async function runGroupComparison() {
  els.compareStatusMsg.className = 'status-note';
  els.compareStatusMsg.textContent = 'Comparing groups...';
  els.btnRunCompare.disabled = true;

  try {
    const payload = {
      groups: [
        {
          name: els.groupAName.value.trim() || 'Group A (Baseline)',
          sessionIds: Array.from(state.groupAIds),
        },
        {
          name: els.groupBName.value.trim() || 'Group B (Variant)',
          sessionIds: Array.from(state.groupBIds),
        },
      ],
    };

    const comparison = await fetchJson('/api/compare/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    renderComparisonResult(comparison);
    els.compareStatusMsg.textContent = `Compared ${comparison.groups[0].sessions_count} vs ${comparison.groups[1].sessions_count} sessions.`;
  } catch (err) {
    els.compareStatusMsg.className = 'status-note error';
    els.compareStatusMsg.textContent = err.message || 'Comparison failed';
  } finally {
    els.btnRunCompare.disabled = false;
  }
}

function downloadComparisonMarkdown() {
  if (!state.lastComparison) return;
  const md = buildComparisonMarkdown(state.lastComparison);
  const blob = new Blob([md], { type: 'text/markdown; charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ab-comparison-report.md';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function closeDrawer() {
  state.selectedSessionId = null;
  els.sessionDrawer.classList.add('hidden');
  els.drawerBackdrop.classList.add('hidden');
}

async function openSessionDrawer(sessionId) {
  state.selectedSessionId = sessionId;
  const { session } = await fetchJson(`/api/sessions/${encodeURIComponent(sessionId)}`);

  els.drawerTitle.textContent = session.id;
  els.drawerSubtitle.textContent = `${session.models.join(', ') || 'no model'} · started ${formatShortTimestamp(session.startedAt)} · ${(session.durationMs / 1000).toFixed(1)}s`;

  els.drawerMeta.innerHTML = `
    <div class="meta-box"><div class="k">Total Tokens</div><div class="v">${formatTokens(session.totalTokens)}</div></div>
    <div class="meta-box"><div class="k">Est. Cost</div><div class="v">${formatUsd(session.totalCostUsd)}</div></div>
    <div class="meta-box"><div class="k">Cache Hit</div><div class="v">${formatPercent(session.cacheHitRate)}</div></div>
    <div class="meta-box"><div class="k">Steps / Turns</div><div class="v">${session.stepCount} / ${session.turnCount}</div></div>
    <div class="meta-box"><div class="k">Tool Calls</div><div class="v">${session.toolCallCount}</div></div>
    <div class="meta-box"><div class="k">Corrupted Lines</div><div class="v">${session.corruptedLines}</div></div>
  `;

  if (!session.steps || session.steps.length === 0) {
    els.drawerSteps.innerHTML = '<div class="empty-state">No steps recorded in this transcript.</div>';
  } else {
    els.drawerSteps.innerHTML = session.steps
      .map((step) => {
        const cls = step.type === 'PLANNER_RESPONSE' ? 'step-planner' : step.type === 'USER_INPUT' ? 'step-user' : '';
        const toolsHtml = step.toolCalls?.length
          ? `<div class="tool-chips">${step.toolCalls.map((tc) => `<span class="tool-chip">${escapeHtml(tc.name)}</span>`).join('')}</div>`
          : '';
        const truncHtml = step.truncatedFields?.length
          ? `<span class="badge badge-warning">truncated: ${escapeHtml(step.truncatedFields.join(', '))}</span>`
          : '';
        const metricsHtml =
          step.totalTokens > 0
            ? `<div class="step-metrics">
                <span>in ${formatTokens(step.inputTokens)}</span>
                <span>cache ${formatTokens(step.cacheReadTokens)}</span>
                <span>out ${formatTokens(step.outputTokens)}</span>
                <span>cost ${formatUsd(step.cost?.totalCostUsd || 0)}</span>
              </div>`
            : '';
        const contentHtml = step.content ? `<div class="step-content">${escapeHtml(step.content)}</div>` : '';

        return `
          <article class="step-card ${cls}">
            <div class="step-head">
              <span class="step-title">#${step.stepIndex} · ${escapeHtml(step.type)} (${escapeHtml(step.source)})</span>
              <span>${step.model ? `<span class="badge badge-model">${escapeHtml(step.model)}</span>` : ''} ${truncHtml}</span>
            </div>
            ${metricsHtml}
            ${toolsHtml}
            ${contentHtml}
          </article>
        `;
      })
      .join('');
  }

  els.drawerBackdrop.classList.remove('hidden');
  els.sessionDrawer.classList.remove('hidden');
}

function connectSse() {
  const source = new EventSource('/api/events');

  source.addEventListener('connected', (evt) => {
    els.sseStatus.className = 'sse-pill sse-live';
    try {
      const payload = JSON.parse(evt.data);
      els.sseStatusText.textContent = `SSE Live (${payload.sessions ?? 0} sessions)`;
    } catch {
      els.sseStatusText.textContent = 'SSE Live';
    }
  });

  source.addEventListener('reindex', async () => {
    els.sseStatus.className = 'sse-pill sse-live';
    els.sseStatusText.textContent = 'SSE Synced';
    await loadAllDashboardData();
  });

  source.onerror = () => {
    els.sseStatus.className = 'sse-pill sse-error';
    els.sseStatusText.textContent = 'SSE Reconnecting...';
  };
}

function wireEvents() {
  els.btnReindex.addEventListener('click', async () => {
    els.btnReindex.disabled = true;
    els.btnReindex.textContent = 'Reindexing...';
    try {
      await fetchJson('/api/reindex', { method: 'POST' });
      await loadAllDashboardData();
    } finally {
      els.btnReindex.disabled = false;
      els.btnReindex.textContent = 'Reindex';
    }
  });

  els.budgetForm.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    els.budgetSaveMsg.className = 'status-note';
    els.budgetSaveMsg.textContent = 'Saving...';
    try {
      const perModelText = els.inputPerModelJson.value.trim() || '{}';
      const perModel = JSON.parse(perModelText);
      const payload = {
        globalMaxTokens: els.inputGlobalTokens.value === '' ? null : Number(els.inputGlobalTokens.value),
        globalMaxCostUsd: els.inputGlobalCost.value === '' ? null : Number(els.inputGlobalCost.value),
        perModel,
      };
      await fetchJson('/api/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const alertsRes = await fetchJson('/api/alerts');
      renderAlerts(alertsRes.alerts);
      els.budgetSaveMsg.textContent = 'Saved & re-evaluated.';
    } catch (err) {
      els.budgetSaveMsg.className = 'status-note error';
      els.budgetSaveMsg.textContent = err.message || 'Save failed';
    }
  });

  els.filterSearch.addEventListener('input', () => {
    state.search = els.filterSearch.value.trim();
    loadSessions();
  });

  els.filterModel.addEventListener('change', () => {
    state.model = els.filterModel.value;
    loadSessions();
  });

  els.filterMinTokens.addEventListener('input', () => {
    state.minTokens = els.filterMinTokens.value.trim();
    loadSessions();
  });

  els.btnClearFilters.addEventListener('click', () => {
    state.search = '';
    state.model = '';
    state.minTokens = '';
    els.filterSearch.value = '';
    els.filterModel.value = '';
    els.filterMinTokens.value = '';
    loadSessions();
  });

  document.querySelectorAll('.sessions-table th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const field = th.getAttribute('data-sort');
      if (state.sort === field) {
        state.order = state.order === 'desc' ? 'asc' : 'desc';
      } else {
        state.sort = field;
        state.order = 'desc';
      }
      loadSessions();
    });
  });

  els.sessionsBody.addEventListener('click', (evt) => {
    const tr = evt.target.closest('tr[data-session-id]');
    if (!tr) return;
    openSessionDrawer(tr.getAttribute('data-session-id'));
  });

  els.btnCloseDrawer.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);
  window.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') closeDrawer();
  });

  els.tabOverview.addEventListener('click', () => setActiveTab('overview'));
  els.tabCompare.addEventListener('click', () => {
    setActiveTab('compare');
    if (!state.lastComparison && state.allSessions.length > 0) {
      runGroupComparison();
    }
  });

  els.groupASessions.addEventListener('change', (evt) => {
    const input = evt.target.closest('input[type="checkbox"]');
    if (!input) return;
    if (input.checked) state.groupAIds.add(input.value);
    else state.groupAIds.delete(input.value);
  });

  els.groupBSessions.addEventListener('change', (evt) => {
    const input = evt.target.closest('input[type="checkbox"]');
    if (!input) return;
    if (input.checked) state.groupBIds.add(input.value);
    else state.groupBIds.delete(input.value);
  });

  els.btnGroupAClear.addEventListener('click', () => {
    state.groupAIds.clear();
    renderSessionChecklist(els.groupASessions, 'A', state.groupAIds);
  });

  els.btnGroupBClear.addEventListener('click', () => {
    state.groupBIds.clear();
    renderSessionChecklist(els.groupBSessions, 'B', state.groupBIds);
  });

  els.btnRunCompare.addEventListener('click', runGroupComparison);
  els.btnDownloadCompareMd.addEventListener('click', downloadComparisonMarkdown);
}

wireEvents();
connectSse();
loadAllDashboardData().catch((err) => {
  els.sessionsBody.innerHTML = `<tr><td colspan="10" class="empty-state">Failed to load telemetry: ${escapeHtml(err.message)}</td></tr>`;
});
