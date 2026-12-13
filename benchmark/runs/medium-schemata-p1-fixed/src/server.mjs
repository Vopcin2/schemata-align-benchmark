import http from 'node:http';
import { buildSummary, evaluateAlerts, querySessions } from './analytics.mjs';
import { TelemetryStore } from './store.mjs';

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

/**
 * Create a Node.js HTTP server exposing the telemetry REST API.
 * @param {{ store: TelemetryStore, defaultMaxTokens?: number }} options
 */
export function createTelemetryServer({ store, defaultMaxTokens = 150000 }) {
  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;

      if (pathname === '/api/health') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        return sendJson(res, 200, {
          ok: true,
          sessions: store.getSessions().length
        });
      }

      if (pathname === '/api/sessions') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        try {
          const sessions = querySessions(store.getSessionSummaries(), {
            model: url.searchParams.get('model') ?? undefined,
            minTokens: url.searchParams.get('minTokens') ?? undefined,
            sort: url.searchParams.get('sort') ?? undefined,
            order: url.searchParams.get('order') ?? undefined
          });
          return sendJson(res, 200, { sessions });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (pathname.startsWith('/api/sessions/')) {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const rawId = pathname.slice('/api/sessions/'.length);
        if (!rawId || rawId.includes('/')) {
          return sendJson(res, 404, { error: 'Not found' });
        }
        let id;
        try {
          id = decodeURIComponent(rawId);
        } catch {
          return sendJson(res, 400, { error: 'Invalid session id encoding' });
        }
        const session = store.getSessionById(id);
        if (!session) {
          return sendJson(res, 404, { error: 'Session not found', id });
        }
        return sendJson(res, 200, { session });
      }

      if (pathname === '/api/summary') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        return sendJson(res, 200, buildSummary(store.getSessions()));
      }

      if (pathname === '/api/reindex') {
        if (method !== 'POST') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const result = await store.scan();
        return sendJson(res, 200, {
          ok: true,
          indexed: result.indexed,
          parsed: result.parsed,
          cached: result.cached,
          removed: result.removed
        });
      }

      if (pathname === '/api/alerts') {
        if (method !== 'GET') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        const maxTokensParam = url.searchParams.get('maxTokens');
        const maxTokens =
          maxTokensParam !== null && maxTokensParam.trim() !== ''
            ? Number(maxTokensParam)
            : defaultMaxTokens;
        if (!Number.isFinite(maxTokens) || maxTokens < 0) {
          return sendJson(res, 400, { error: `Invalid maxTokens parameter: ${maxTokensParam}` });
        }
        return sendJson(res, 200, evaluateAlerts(store.getSessions(), { maxTokens }));
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { error: err?.message || 'Internal server error' });
    }
  });

  return server;
}

/**
 * Initialize store, perform initial scan, and start listening on host:port.
 * @param {{ root: string, port?: number, host?: string, storePath?: string, maxTokens?: number }} options
 */
export async function startTelemetryServer({
  root,
  port = 0,
  host = '127.0.0.1',
  storePath,
  maxTokens = 150000
}) {
  const store = new TelemetryStore({ root, storePath });
  await store.scan();

  const server = createTelemetryServer({ store, defaultMaxTokens: maxTokens });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    server,
    store,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`
  };
}
