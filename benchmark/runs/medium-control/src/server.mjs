import http from 'node:http';
import {
  DEFAULT_MAX_TOKENS,
  compareSessions,
  evaluateAlerts,
  formatSessionsCsv,
  querySessions,
  summarizeSessions,
} from './analytics.mjs';
import { BudgetStore } from './budgets.mjs';
import { DEFAULT_STORE_PATH, TelemetryStore } from './store.mjs';

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, statusCode, contentType, body, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new RangeError('Request body too large');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw.length === 0) {
    throw new RangeError('Request body must be valid JSON');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new RangeError('Invalid JSON request body');
  }
}

export function createTelemetryServer({
  store,
  budgetStore,
  maxTokens = DEFAULT_MAX_TOKENS,
}) {
  if (!store) {
    throw new Error('createTelemetryServer needs a TelemetryStore instance');
  }

  const activeBudgetStore = budgetStore ?? new BudgetStore({ storePath: store.storePath });

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      if (pathname === '/api/health') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        return sendJson(res, 200, {
          ok: true,
          sessions: store.getSessions().length,
        });
      }

      if (pathname === '/api/sessions') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const model = parsedUrl.searchParams.get('model') ?? undefined;
        const minTokens = parsedUrl.searchParams.get('minTokens') ?? undefined;
        const sort = parsedUrl.searchParams.get('sort') ?? undefined;
        const order = parsedUrl.searchParams.get('order') ?? 'desc';

        const sessions = querySessions(store.getSessions(), {
          model,
          minTokens,
          sort,
          order,
        });
        return sendJson(res, 200, { sessions });
      }

      const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        let sessionId;
        try {
          sessionId = decodeURIComponent(sessionMatch[1]);
        } catch {
          return sendJson(res, 400, { error: 'Invalid session id encoding' });
        }

        const session = store.getSession(sessionId);
        if (!session) {
          return sendJson(res, 404, { error: 'Session not found', id: sessionId });
        }
        return sendJson(res, 200, { session });
      }

      if (pathname === '/api/summary') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const summary = summarizeSessions(store.getSessions());
        return sendJson(res, 200, summary);
      }

      if (pathname === '/api/reindex') {
        if (method !== 'POST') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const force = parsedUrl.searchParams.get('force') === 'true';
        const result = await store.scan({ force });
        return sendJson(res, 200, {
          ok: true,
          indexed: result.indexed,
          parsed: result.parsed,
          cached: result.cached,
          removed: result.removed,
        });
      }

      if (pathname === '/api/alerts') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const maxTokensParam =
          parsedUrl.searchParams.get('maxTokens') ??
          parsedUrl.searchParams.get('max_tokens');
        const threshold = maxTokensParam !== null ? Number(maxTokensParam) : maxTokens;
        const budgets = await activeBudgetStore.get();
        const result = evaluateAlerts(store.getSessions(), {
          maxTokens: threshold,
          budgets,
          explicitMaxTokens: maxTokensParam !== null,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/budgets') {
        if (method === 'GET') {
          const budgets = await activeBudgetStore.get();
          return sendJson(res, 200, budgets);
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const saved = await activeBudgetStore.save(body);
          return sendJson(res, 200, saved);
        }
        return sendJson(res, 405, { error: 'Method not allowed' });
      }

      if (pathname === '/api/compare') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const idA = parsedUrl.searchParams.get('a');
        const idB = parsedUrl.searchParams.get('b');
        if (!idA || !idB) {
          return sendJson(res, 400, { error: 'Missing required query parameters: a and b' });
        }
        const sessionA = store.getSession(idA);
        const sessionB = store.getSession(idB);
        if (!sessionA || !sessionB) {
          const missing = [];
          if (!sessionA) missing.push(idA);
          if (!sessionB) missing.push(idB);
          return sendJson(res, 404, { error: 'Session not found', missing });
        }
        return sendJson(res, 200, compareSessions(sessionA, sessionB));
      }

      if (pathname === '/api/export') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const format = (parsedUrl.searchParams.get('format') ?? 'json').toLowerCase();
        if (format !== 'csv' && format !== 'json') {
          return sendJson(res, 400, { error: `Invalid format: ${format}. Use csv or json.` });
        }

        const model = parsedUrl.searchParams.get('model') ?? undefined;
        const minTokens = parsedUrl.searchParams.get('minTokens') ?? undefined;
        const sort = parsedUrl.searchParams.get('sort') ?? undefined;
        const order = parsedUrl.searchParams.get('order') ?? 'desc';

        const sessions = querySessions(store.getSessions(), {
          model,
          minTokens,
          sort,
          order,
        });

        if (format === 'csv') {
          const csv = formatSessionsCsv(sessions);
          return sendText(res, 200, 'text/csv; charset=utf-8', csv, {
            'Content-Disposition': 'attachment; filename="sessions.csv"',
          });
        }

        return sendJson(res, 200, { sessions });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof RangeError) {
        return sendJson(res, 400, { error: err.message });
      }
      return sendJson(res, 500, { error: err?.message || 'Internal server error' });
    }
  });

  return server;
}

export async function startTelemetryServer({
  root,
  storePath = DEFAULT_STORE_PATH,
  port = 0,
  host = '127.0.0.1',
  maxTokens = DEFAULT_MAX_TOKENS,
} = {}) {
  const store = new TelemetryStore({ root, storePath });
  await store.scan();
  const budgetStore = new BudgetStore({ storePath: store.storePath });

  const server = createTelemetryServer({ store, budgetStore, maxTokens });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${host}:${boundPort}`;

  const close = () =>
    new Promise((resolve, reject) => {
      server.closeAllConnections();
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });

  return {
    server,
    store,
    budgetStore,
    host,
    port: boundPort,
    url,
    close,
  };
}
