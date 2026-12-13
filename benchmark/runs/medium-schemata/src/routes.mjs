import {
  buildSummary,
  compareSessions,
  computeAlerts,
  DEFAULT_MAX_TOKENS,
  filterAndSortSessions,
  formatSessionsCsv,
} from './analytics.mjs';
import { BudgetStore } from './budgets.mjs';

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendCsv(res, statusCode, csvText) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Length': Buffer.byteLength(csvText),
  });
  res.end(csvText);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const err = new Error('Request body exceeds 1MB limit');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    const err = new Error('Request body is required');
    err.statusCode = 400;
    throw err;
  }

  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body');
    err.statusCode = 400;
    throw err;
  }
}

export function createRouter({
  store,
  budgetStore = new BudgetStore({ storePath: store.storePath }),
  defaultMaxTokens = DEFAULT_MAX_TOKENS,
}) {
  return async function handleRequest(req, res) {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          sessions: store.getSessionCount(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/sessions') {
        const model = url.searchParams.get('model') || undefined;
        const minTokens = url.searchParams.get('minTokens') ?? undefined;
        const sort = url.searchParams.get('sort') || undefined;
        const order = url.searchParams.get('order') || undefined;

        const sessions = filterAndSortSessions(store.getSessions(), {
          model,
          minTokens,
          sort,
          order,
        });
        sendJson(res, 200, { sessions });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/sessions/')) {
        const rawId = pathname.slice('/api/sessions/'.length);
        if (rawId.length > 0 && !rawId.includes('/')) {
          let id;
          try {
            id = decodeURIComponent(rawId);
          } catch {
            sendJson(res, 400, { error: 'Invalid session id encoding' });
            return;
          }

          const session = store.getSessionById(id);
          if (!session) {
            sendJson(res, 404, { error: 'Session not found', id });
            return;
          }
          sendJson(res, 200, { session });
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/summary') {
        const summary = buildSummary(store.getSessions());
        sendJson(res, 200, summary);
        return;
      }

      if (method === 'POST' && pathname === '/api/reindex') {
        const forceParam = url.searchParams.get('force');
        const force = forceParam === '1' || forceParam === 'true';
        const result = await store.scan({ force });
        sendJson(res, 200, {
          ok: true,
          indexed: result.indexed,
          parsed: result.parsed,
          cached: result.cached,
          removed: result.removed,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/budgets') {
        const budgets = await budgetStore.get();
        sendJson(res, 200, budgets);
        return;
      }

      if (method === 'POST' && pathname === '/api/budgets') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, err.statusCode || 400, {
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }

        try {
          const saved = await budgetStore.save(body);
          sendJson(res, 200, saved);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/alerts') {
        const queryMax =
          url.searchParams.get('maxTokens') ?? url.searchParams.get('max_tokens');
        const maxTokens =
          queryMax !== null && queryMax !== '' ? Number(queryMax) : undefined;
        const budgets = await budgetStore.get();
        const payload = computeAlerts(store.getSessions(), {
          maxTokens,
          defaultMaxTokens,
          budgets,
        });
        sendJson(res, 200, payload);
        return;
      }

      if (method === 'GET' && pathname === '/api/compare') {
        const aId = url.searchParams.get('a');
        const bId = url.searchParams.get('b');
        if (!aId || !bId) {
          sendJson(res, 400, { error: 'Query parameters "a" and "b" are required' });
          return;
        }

        const sessionA = store.getSessionById(aId);
        const sessionB = store.getSessionById(bId);
        if (!sessionA || !sessionB) {
          const missing = [];
          if (!sessionA) missing.push(aId);
          if (!sessionB) missing.push(bId);
          sendJson(res, 404, { error: 'Session not found', missing });
          return;
        }

        sendJson(res, 200, compareSessions(sessionA, sessionB));
        return;
      }

      if (method === 'GET' && pathname === '/api/export') {
        const format = (url.searchParams.get('format') || 'json').toLowerCase();
        if (format !== 'csv' && format !== 'json') {
          sendJson(res, 400, { error: 'Unsupported format. Use "csv" or "json".' });
          return;
        }

        const model = url.searchParams.get('model') || undefined;
        const minTokens = url.searchParams.get('minTokens') ?? undefined;
        const sort = url.searchParams.get('sort') || undefined;
        const order = url.searchParams.get('order') || undefined;

        const sessions = filterAndSortSessions(store.getSessions(), {
          model,
          minTokens,
          sort,
          order,
        });

        if (format === 'csv') {
          sendCsv(res, 200, formatSessionsCsv(sessions));
          return;
        }

        sendJson(res, 200, { sessions, count: sessions.length });
        return;
      }

      sendJson(res, 404, { error: 'Not found', method, path: pathname });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
}
