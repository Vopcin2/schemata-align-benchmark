async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

export function getAnalytics() {
  return fetchJson('/api/analytics');
}

export function getSessions(params = {}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      qs.set(key, String(value));
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return fetchJson(`/api/sessions${suffix}`);
}

export function getSessionDetail(id) {
  return fetchJson(`/api/sessions/${encodeURIComponent(id)}`);
}

export function getAlerts() {
  return fetchJson('/api/alerts');
}

export function getBudgets() {
  return fetchJson('/api/budgets');
}

export function saveBudgets(budgets) {
  return fetchJson('/api/budgets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(budgets),
  });
}

export function triggerReindex() {
  return fetchJson('/api/reindex', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
}

export function compareGroups(groups) {
  return fetchJson('/api/compare/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groups }),
  });
}

export function subscribeEvents({ onConnected, onReindex, onBudgets, onError }) {
  const source = new EventSource('/api/events');
  source.addEventListener('connected', (event) => {
    const data = JSON.parse(event.data || '{}');
    onConnected?.(data);
  });
  source.addEventListener('reindex', (event) => {
    const data = JSON.parse(event.data || '{}');
    onReindex?.(data);
  });
  source.addEventListener('budgets', (event) => {
    const data = JSON.parse(event.data || '{}');
    onBudgets?.(data);
  });
  source.onerror = (err) => {
    onError?.(err);
  };
  return source;
}
