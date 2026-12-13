import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TelemetryStore } from './store.mjs';
import { computeAnalytics, filterSessions, formatSessionsCsv, summarizeSession } from './analytics.mjs';
import { evaluateAlerts } from './alerts.mjs';
import { SseHub } from './sse.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
});

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, statusCode, body, contentType, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    ...extraHeaders
  });
  res.end(body);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Request body too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

async function serveStaticFile(res, publicDir, urlPathname) {
  const relPath = urlPathname === '/' ? 'index.html' : urlPathname.replace(/^\/+/, '');
  const normalizedPublic = path.resolve(publicDir);
  const targetPath = path.resolve(normalizedPublic, relPath);

  if (targetPath !== normalizedPublic && !targetPath.startsWith(normalizedPublic + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return;
  }

  try {
    const st = await fs.stat(targetPath);
    if (!st.isFile()) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const content = await fs.readFile(targetPath);
    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    throw err;
  }
}

export function createTelemetryServer({
  rootDir,
  storePath,
  store = null,
  hub = null,
  publicDir = DEFAULT_PUBLIC_DIR
} = {}) {
  const telemetryStore = store || new TelemetryStore({ rootDir, storePath });
  const sseHub = hub || new SseHub();

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // Health
      if (method === 'GET' && pathname === '/api/health') {
        const sessions = telemetryStore.getSessions();
        sendJson(res, 200, { ok: true, sessions: sessions.length });
        return;
      }

      // SSE Events
      if (method === 'GET' && pathname === '/api/events') {
        sseHub.addClient(req, res, {
          sessions: telemetryStore.getSessions().length
        });
        return;
      }

      // Sessions list with filtering & sorting
      if (method === 'GET' && pathname === '/api/sessions') {
        const query = {
          model: parsedUrl.searchParams.get('model') || undefined,
          minTokens: parsedUrl.searchParams.get('minTokens') || undefined,
          search: parsedUrl.searchParams.get('search') || undefined,
          sort: parsedUrl.searchParams.get('sort') || undefined,
          order: parsedUrl.searchParams.get('order') || undefined
        };
        const sessions = filterSessions(telemetryStore.getSessions(), query);
        sendJson(res, 200, { sessions });
        return;
      }

      // Single session detail with steps
      if (method === 'GET' && pathname.startsWith('/api/sessions/')) {
        const rawId = pathname.slice('/api/sessions/'.length);
        let sessionId;
        try {
          sessionId = decodeURIComponent(rawId);
        } catch {
          sendJson(res, 400, { error: 'Invalid session id encoding' });
          return;
        }
        const session = telemetryStore.getSessionById(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, { session });
        return;
      }

      // Analytics rollups
      if (method === 'GET' && pathname === '/api/analytics') {
        const analytics = computeAnalytics(telemetryStore.getSessions());
        sendJson(res, 200, analytics);
        return;
      }

      // Reindex + SSE broadcast
      if (method === 'POST' && pathname === '/api/reindex') {
        const result = await telemetryStore.reindex();
        const payload = {
          ok: true,
          indexed: result.indexed,
          parsed: result.parsed,
          cached: result.cached,
          removed: result.removed,
          updatedAt: result.updatedAt
        };
        sseHub.broadcast('reindex', payload);
        sendJson(res, 200, payload);
        return;
      }

      // Alerts evaluation
      if (method === 'GET' && pathname === '/api/alerts') {
        const analytics = computeAnalytics(telemetryStore.getSessions());
        const budgets = telemetryStore.getBudgets();
        const alerts = evaluateAlerts(analytics, budgets);
        sendJson(res, 200, { alerts });
        return;
      }

      // Budgets GET
      if (method === 'GET' && pathname === '/api/budgets') {
        const budgets = telemetryStore.getBudgets();
        sendJson(res, 200, { ...budgets, budgets });
        return;
      }

      // Budgets POST
      if (method === 'POST' && pathname === '/api/budgets') {
        const body = await readJsonBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { error: 'Budgets payload must be a JSON object' });
          return;
        }
        const saved = await telemetryStore.saveBudgets(body);
        sseHub.broadcast('budgets', { ok: true, budgets: saved });
        sendJson(res, 200, { ok: true, ...saved, budgets: saved });
        return;
      }

      // Export CSV or JSON
      if (method === 'GET' && pathname === '/api/export') {
        const format = (parsedUrl.searchParams.get('format') || 'json').toLowerCase();
        const sessions = telemetryStore.getSessions();
        if (format === 'csv') {
          const csv = formatSessionsCsv(sessions);
          sendText(res, 200, csv, 'text/csv; charset=utf-8', {
            'Content-Disposition': 'attachment; filename="telemetry-sessions.csv"',
            'Cache-Control': 'no-store'
          });
          return;
        }
        if (format === 'json') {
          const analytics = computeAnalytics(sessions);
          const budgets = telemetryStore.getBudgets();
          const alerts = evaluateAlerts(analytics, budgets);
          sendJson(
            res,
            200,
            {
              exported_at: new Date().toISOString(),
              analytics,
              budgets,
              alerts,
              sessions: sessions.map(summarizeSession)
            },
            {
              'Content-Disposition': 'attachment; filename="telemetry-export.json"'
            }
          );
          return;
        }
        sendJson(res, 400, { error: 'Unsupported export format. Use csv or json.' });
        return;
      }

      // Unknown /api/* route
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      // Static frontend assets
      if (method === 'GET' || method === 'HEAD') {
        await serveStaticFile(res, publicDir, pathname);
        return;
      }

      sendJson(res, 405, { error: `Method not allowed: ${method}` });
    } catch (err) {
      const status = err?.statusCode || 500;
      if (!res.headersSent) {
        sendJson(res, status, { error: err?.message || 'Internal server error' });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  server.on('close', () => {
    sseHub.closeAll();
  });

  return { server, store: telemetryStore, hub: sseHub };
}

export async function startTelemetryServer({
  host = '127.0.0.1',
  port = 3840,
  rootDir,
  storePath,
  publicDir = DEFAULT_PUBLIC_DIR
} = {}) {
  const { server, store, hub } = createTelemetryServer({
    rootDir,
    storePath,
    publicDir
  });

  await store.reindex();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${host}:${actualPort}`;

  return { server, store, hub, port: actualPort, url };
}
