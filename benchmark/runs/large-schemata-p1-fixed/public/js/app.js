import {
  formatCompactTokens,
  renderDailyTokensSvg,
  renderModelUsageSvg,
  renderCacheBreakdownSvg
} from './charts.js';

const state = {
  analytics: null,
  sessions: [],
  alerts: [],
  budgets: null,
  filters: {
    search: '',
    model: '',
    minTokens: '',
    sort: 'started_at',
    order: 'desc'
  }
};

const els = {
  sseBadge: document.getElementById('sse-badge'),
  sseLabel: document.getElementById('sse-label'),
  btnReindex: document.getElementById('btn-reindex'),
  kpiSessions: document.getElementById('kpi-sessions'),
  kpiSessionsSub: document.getElementById('kpi-sessions-sub'),
  kpiTokens: document.getElementById('kpi-tokens'),
  kpiTokensSub: document.getElementById('kpi-tokens-sub'),
  kpiCache: document.getElementById('kpi-cache'),
  kpiCacheSub: document.getElementById('kpi-cache-sub'),
  kpiCost: document.getElementById('kpi-cost'),
  kpiCostSub: document.getElementById('kpi-cost-sub'),
  kpiAlerts: document.getElementById('kpi-alerts'),
  kpiAlertsSub: document.getElementById('kpi-alerts-sub'),
  chartDaily: document.getElementById('chart-daily'),
  chartModels: document.getElementById('chart-models'),
  chartCache: document.getElementById('chart-cache'),
  alertsList: document.getElementById('alerts-list'),
  alertsCountBadge: document.getElementById('alerts-count-badge'),
  budgetForm: document.getElementById('budget-form'),
  inputGlobalTokens: document.getElementById('input-global-tokens'),
  inputGlobalCost: document.getElementById('input-global-cost'),
  inputPerModel: document.getElementById('input-per-model'),
  budgetSaveStatus: document.getElementById('budget-save-status'),
  btnResetBudgets: document.getElementById('btn-reset-budgets'),
  sessionsTbody: document.getElementById('sessions-tbody'),
  sessionsCountLabel: document.getElementById('sessions-count-label'),
  filterSearch: document.getElementById('filter-search'),
  filterModel: document.getElementById('filter-model'),
  filterMinTokens: document.getElementById('filter-min-tokens'),
  filterSort: document.getElementById('filter-sort'),
  filterOrder: document.getElementById('filter-order'),
  drawer: document.getElementById('session-drawer'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  drawerClose: document.getElementById('drawer-close'),
  drawerTitle: document.getElementById('drawer-title'),
  drawerSubtitle: document.getElementById('drawer-subtitle'),
  drawerBody: document.getElementById('drawer-body')
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function fmtPct(rate) {
  return `${((Number(rate) || 0) * 100).toFixed(1)}%`;
}

function fmtUsd(usd) {
  return `$${(Number(usd) || 0).toFixed(4)}`;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function renderKpisAndCharts() {
  const a = state.analytics;
  if (!a) return;
  const t = a.totals;

  els.kpiSessions.textContent = fmtNum(t.sessions);
  els.kpiSessionsSub.textContent = `${t.non_empty_sessions} active · ${t.turns} turns · ${t.tool_calls} tool calls`;

  els.kpiTokens.textContent = formatCompactTokens(t.total_tokens);
  els.kpiTokensSub.textContent = `In ${formatCompactTokens(t.input_tokens)} · Cache ${formatCompactTokens(t.cache_read_tokens)} · Out ${formatCompactTokens(t.output_tokens)}`;

  els.kpiCache.textContent = fmtPct(t.cache_hit_rate);
  els.kpiCacheSub.textContent = `${fmtNum(t.cache_read_tokens)} cached prompt tokens`;

  els.kpiCost.textContent = fmtUsd(t.estimated_cost_usd);
  els.kpiCostSub.textContent = `${a.by_model.length} model(s) · ${t.corrupted_lines} corrupted lines skipped`;

  els.chartDaily.innerHTML = renderDailyTokensSvg(a.by_day);
  els.chartModels.innerHTML = renderModelUsageSvg(a.by_model);
  els.chartCache.innerHTML = renderCacheBreakdownSvg(a.cache_distribution);

  // Populate model filter dropdown while preserving selection
  const current = state.filters.model;
  const modelOptions = ['<option value="">All Models</option>'].concat(
    a.by_model.map(
      (m) => `<option value="${escapeHtml(m.model)}"${m.model === current ? ' selected' : ''}>${escapeHtml(m.model)}</option>`
    )
  );
  els.filterModel.innerHTML = modelOptions.join('');
}

function renderAlerts() {
  const alerts = state.alerts || [];
  const criticalCount = alerts.filter((a) => a.severity === 'critical').length;
  els.kpiAlerts.textContent = String(alerts.length);
  els.kpiAlerts.className = `kpi-value ${criticalCount > 0 ? 'accent-rose' : alerts.length > 0 ? 'accent-amber' : 'accent-emerald'}`;
  els.kpiAlertsSub.textContent = criticalCount > 0
    ? `${criticalCount} critical threshold exceeded`
    : alerts.length > 0
      ? 'Approaching configured budget'
      : 'All budgets within limits';

  els.alertsCountBadge.textContent = `${alerts.length} active`;

  if (alerts.length === 0) {
    els.alertsList.innerHTML = `<div class="alert-item"><div class="alert-top"><span class="badge badge-ok">HEALTHY</span><span class="muted">No thresholds exceeded</span></div></div>`;
    return;
  }

  els.alertsList.innerHTML = alerts
    .map((a) => {
      const pct = Math.min(100, Math.round((a.ratio || 0) * 100));
      const color = a.severity === 'critical' ? '#fb7185' : '#fbbf24';
      return `
        <div class="alert-item ${escapeHtml(a.severity)}">
          <div class="alert-top">
            <span class="badge badge-${escapeHtml(a.severity)}">${escapeHtml(a.severity.toUpperCase())}</span>
            <span class="mono">${Math.round((a.ratio || 0) * 100)}%</span>
          </div>
          <div>${escapeHtml(a.message)}</div>
          <div class="meter"><span style="width:${pct}%;background:${color}"></span></div>
        </div>
      `;
    })
    .join('');
}

function renderBudgetsForm() {
  const b = state.budgets;
  if (!b) return;
  els.inputGlobalTokens.value = b.globalMaxTokens ?? '';
  els.inputGlobalCost.value = b.globalMaxCostUsd ?? '';
  els.inputPerModel.value = JSON.stringify(b.perModel || {}, null, 2);
}

function renderSessionsTable() {
  const list = state.sessions || [];
  els.sessionsCountLabel.textContent = `${list.length} session(s) shown`;

  if (list.length === 0) {
    els.sessionsTbody.innerHTML = `<tr><td colspan="10" class="muted center">No sessions match the current filters.</td></tr>`;
    return;
  }

  els.sessionsTbody.innerHTML = list
    .map(
      (s) => `
      <tr data-session-id="${escapeHtml(s.id)}">
        <td class="mono">${escapeHtml(s.id)}</td>
        <td><span class="badge badge-model">${escapeHtml(s.model)}</span></td>
        <td class="mono">${escapeHtml(s.started_at ? s.started_at.replace('T', ' ').replace('Z', '') : '—')}</td>
        <td class="num">${fmtNum(s.turn_count)}</td>
        <td class="num">${fmtNum(s.input_tokens)}</td>
        <td class="num">${fmtNum(s.cache_read_tokens)}</td>
        <td class="num">${fmtNum(s.output_tokens)}</td>
        <td class="num"><strong>${fmtNum(s.total_tokens)}</strong></td>
        <td class="num">${fmtPct(s.cache_hit_rate)}</td>
        <td class="num">${fmtUsd(s.estimated_cost_usd)}</td>
      </tr>
    `
    )
    .join('');
}

async function openSessionDrawer(sessionId) {
  els.drawer.classList.remove('hidden');
  els.drawerTitle.textContent = sessionId;
  els.drawerSubtitle.textContent = 'Loading steps…';
  els.drawerBody.innerHTML = '<p class="muted">Fetching session steps…</p>';

  try {
    const { session } = await fetchJson(`/api/sessions/${encodeURIComponent(sessionId)}`);
    els.drawerSubtitle.textContent = `${session.models.join(', ') || session.model} · ${session.step_count} steps · ${session.turn_count} turns`;

    const summaryHtml = `
      <div class="detail-summary">
        <div class="detail-stat"><div class="muted">Total Tokens</div><strong>${fmtNum(session.total_tokens)}</strong></div>
        <div class="detail-stat"><div class="muted">Cache Hit</div><strong class="accent-emerald">${fmtPct(session.cache_hit_rate)}</strong></div>
        <div class="detail-stat"><div class="muted">Est. Cost</div><strong class="accent-cyan">${fmtUsd(session.estimated_cost_usd)}</strong></div>
        <div class="detail-stat"><div class="muted">Tool Calls</div><strong>${fmtNum(session.tool_call_count)}</strong></div>
      </div>
      ${session.prompt ? `<div class="step-card"><div class="muted">Prompt</div><pre class="step-content">${escapeHtml(session.prompt)}</pre></div>` : ''}
    `;

    const stepsHtml = (session.steps || []).length === 0
      ? '<p class="muted">This session transcript is empty.</p>'
      : session.steps
          .map((step) => {
            const tools = (step.tool_calls || []).map((tc) => tc.name).join(', ');
            const truncated = (step.truncated_fields || []).length > 0
              ? `<span class="badge badge-warning">TRUNCATED</span>`
              : '';
            return `
              <div class="step-card">
                <div class="step-header">
                  <div>
                    <span class="mono">#${step.step_index}</span>
                    <strong>${escapeHtml(step.type)}</strong>
                    ${step.model ? `<span class="badge badge-model">${escapeHtml(step.model)}</span>` : ''}
                    ${truncated}
                  </div>
                  <span class="muted mono">${escapeHtml(step.created_at || '')}</span>
                </div>
                ${step.total_tokens > 0 ? `
                  <div class="step-metrics">
                    <span>in:${fmtNum(step.input_tokens)}</span>
                    <span>cache:${fmtNum(step.cache_read_tokens)}</span>
                    <span>out:${fmtNum(step.output_tokens)}</span>
                    <span>hit:${fmtPct(step.cache_hit_rate)}</span>
                    <span>cost:${fmtUsd(step.estimated_cost_usd)}</span>
                  </div>
                ` : ''}
                ${tools ? `<div class="muted">Tools: <span class="mono">${escapeHtml(tools)}</span></div>` : ''}
                ${step.content ? `<pre class="step-content">${escapeHtml(step.content)}</pre>` : ''}
              </div>
            `;
          })
          .join('');

    els.drawerBody.innerHTML = summaryHtml + stepsHtml;
  } catch (err) {
    els.drawerBody.innerHTML = `<p class="accent-rose">Failed to load session: ${escapeHtml(err.message)}</p>`;
  }
}

function closeDrawer() {
  els.drawer.classList.add('hidden');
}

async function loadSessions() {
  const params = new URLSearchParams();
  if (state.filters.search) params.set('search', state.filters.search);
  if (state.filters.model) params.set('model', state.filters.model);
  if (state.filters.minTokens) params.set('minTokens', state.filters.minTokens);
  if (state.filters.sort) params.set('sort', state.filters.sort);
  if (state.filters.order) params.set('order', state.filters.order);

  const data = await fetchJson(`/api/sessions?${params.toString()}`);
  state.sessions = data.sessions || [];
  renderSessionsTable();
}

async function refreshAll() {
  const [analytics, alertsRes, budgetsRes] = await Promise.all([
    fetchJson('/api/analytics'),
    fetchJson('/api/alerts'),
    fetchJson('/api/budgets')
  ]);
  state.analytics = analytics;
  state.alerts = alertsRes.alerts || [];
  state.budgets = budgetsRes.budgets || budgetsRes;

  renderKpisAndCharts();
  renderAlerts();
  renderBudgetsForm();
  await loadSessions();
}

function connectSse() {
  const es = new EventSource('/api/events');

  es.addEventListener('connected', () => {
    els.sseBadge.className = 'status-pill status-connected';
    els.sseLabel.textContent = 'Live SSE Connected';
  });

  es.addEventListener('reindex', () => {
    refreshAll().catch(console.error);
  });

  es.addEventListener('budgets', () => {
    refreshAll().catch(console.error);
  });

  es.onerror = () => {
    els.sseBadge.className = 'status-pill status-error';
    els.sseLabel.textContent = 'SSE Reconnecting…';
  };
}

function wireEvents() {
  els.btnReindex.addEventListener('click', async () => {
    els.btnReindex.disabled = true;
    els.btnReindex.textContent = 'Reindexing…';
    try {
      await fetchJson('/api/reindex', { method: 'POST' });
      await refreshAll();
    } finally {
      els.btnReindex.disabled = false;
      els.btnReindex.textContent = 'Reindex';
    }
  });

  els.filterSearch.addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    loadSessions().catch(console.error);
  });

  els.filterModel.addEventListener('change', (e) => {
    state.filters.model = e.target.value;
    loadSessions().catch(console.error);
  });

  els.filterMinTokens.addEventListener('input', (e) => {
    state.filters.minTokens = e.target.value;
    loadSessions().catch(console.error);
  });

  els.filterSort.addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    loadSessions().catch(console.error);
  });

  els.filterOrder.addEventListener('click', () => {
    state.filters.order = state.filters.order === 'desc' ? 'asc' : 'desc';
    els.filterOrder.dataset.order = state.filters.order;
    els.filterOrder.textContent = state.filters.order.toUpperCase();
    loadSessions().catch(console.error);
  });

  document.querySelectorAll('.sessions-table th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (state.filters.sort === col) {
        state.filters.order = state.filters.order === 'desc' ? 'asc' : 'desc';
      } else {
        state.filters.sort = col;
        state.filters.order = 'desc';
      }
      els.filterSort.value = state.filters.sort;
      els.filterOrder.textContent = state.filters.order.toUpperCase();
      loadSessions().catch(console.error);
    });
  });

  els.sessionsTbody.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-session-id]');
    if (tr) {
      openSessionDrawer(tr.dataset.sessionId);
    }
  });

  els.drawerClose.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);

  els.budgetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const perModel = JSON.parse(els.inputPerModel.value.trim() || '{}');
      const payload = {
        globalMaxTokens: els.inputGlobalTokens.value ? Number(els.inputGlobalTokens.value) : null,
        globalMaxCostUsd: els.inputGlobalCost.value ? Number(els.inputGlobalCost.value) : null,
        perModel
      };
      await fetchJson('/api/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      els.budgetSaveStatus.textContent = 'Budgets saved';
      await refreshAll();
    } catch (err) {
      els.budgetSaveStatus.textContent = `Error: ${err.message}`;
    }
  });

  els.btnResetBudgets.addEventListener('click', async () => {
    await fetchJson('/api/budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ globalMaxTokens: 1_000_000, globalMaxCostUsd: 5.0, perModel: {} })
    });
    els.budgetSaveStatus.textContent = 'Defaults restored';
    await refreshAll();
  });
}

wireEvents();
connectSse();
refreshAll().catch(console.error);
