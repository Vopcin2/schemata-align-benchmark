import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAnalytics, querySessions } from '../core/analytics.mjs';
import { evaluateAlerts, loadBudgets, saveBudgets } from '../core/budgets.mjs';
import { compareSessionGroups } from '../core/compare.mjs';
import { exportSessionsCsv, exportTelemetryJson, exportTelemetryMarkdown } from '../core/exporter.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', '..', 'public');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
});

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, statusCode, contentType, body, extraHeaders = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    ...extraHeaders,
  });
  res.end(buf);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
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
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStaticFile(res, publicDir, requestPath) {
  const cleanRel = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const resolvedPublic = path.resolve(publicDir);
  const fullPath = path.resolve(resolvedPublic, cleanRel);

  if (!fullPath.startsWith(resolvedPublic + path.sep) && fullPath !== resolvedPublic) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return true;
  }

  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) {
      return false;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.readFile(fullPath);
    sendText(res, 200, contentType, data, {
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
    });
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

/**
 * Create the request handler routing all API, SSE, and static UI requests.
 */
export function createRouter({ store, budgetsPath, sse, publicDir = DEFAULT_PUBLIC_DIR }) {
  return async function handleRequest(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      // Health endpoint
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          sessions: store.getSessionCount(),
          updatedAt: store.updatedAt,
        });
        return;
      }

      // SSE events stream
      if (method === 'GET' && pathname === '/api/events') {
        sse.addClient(req, res, { sessions: store.getSessionCount() });
        return;
      }

      // Sessions list with filtering & sorting
      if (method === 'GET' && pathname === '/api/sessions') {
        const summaries = store.listSessionSummaries();
        const sessions = querySessions(summaries, {
          model: url.searchParams.get('model') || undefined,
          minTokens: url.searchParams.get('minTokens') || undefined,
          search: url.searchParams.get('search') || undefined,
          sort: url.searchParams.get('sort') || undefined,
          order: url.searchParams.get('order') || undefined,
        });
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
        const session = store.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, { session });
        return;
      }

      // Analytics rollups
      if (method === 'GET' && pathname === '/api/analytics') {
        const analytics = computeAnalytics(store.getAllSessionsWithSteps());
        sendJson(res, 200, analytics);
        return;
      }

      // Manual reindex + SSE broadcast
      if (method === 'POST' && pathname === '/api/reindex') {
        const result = await store.reindex();
        sse.broadcast('reindex', {
          type: 'reindex',
          ...result,
        });
        sendJson(res, 200, {
          ok: true,
          ...result,
        });
        return;
      }

      // Budgets read & write
      if (pathname === '/api/budgets' && method === 'GET') {
        const budgets = await loadBudgets(budgetsPath);
        sendJson(res, 200, budgets);
        return;
      }

      if (pathname === '/api/budgets' && method === 'POST') {
        const body = await readJsonBody(req);
        const saved = await saveBudgets(budgetsPath, body);
        sendJson(res, 200, saved);
        return;
      }

      // Dynamic budget alerts
      if (method === 'GET' && pathname === '/api/alerts') {
        const budgets = await loadBudgets(budgetsPath);
        const analytics = computeAnalytics(store.getAllSessionsWithSteps());
        const alerts = evaluateAlerts(analytics, budgets);
        sendJson(res, 200, { alerts });
        return;
      }

      // A/B session group comparison
      if (method === 'POST' && pathname === '/api/compare/groups') {
        const body = await readJsonBody(req);
        const comparison = compareSessionGroups(store.getAllSessionsWithSteps(), body?.groups);
        sendJson(res, 200, comparison);
        return;
      }

      // CSV / JSON / Markdown export
      if (method === 'GET' && pathname === '/api/export') {
        const format = (url.searchParams.get('format') || 'json').toLowerCase();
        const summaries = querySessions(store.listSessionSummaries(), {
          model: url.searchParams.get('model') || undefined,
          minTokens: url.searchParams.get('minTokens') || undefined,
          search: url.searchParams.get('search') || undefined,
          sort: url.searchParams.get('sort') || 'startedAt',
          order: url.searchParams.get('order') || 'desc',
        });

        if (format === 'csv') {
          const csv = exportSessionsCsv(summaries);
          sendText(res, 200, 'text/csv; charset=utf-8', csv, {
            'Content-Disposition': 'attachment; filename="telemetry-sessions.csv"',
            'Cache-Control': 'no-store',
          });
          return;
        }

        if (format === 'json') {
          const analytics = computeAnalytics(store.getAllSessionsWithSteps());
          const budgets = await loadBudgets(budgetsPath);
          const alerts = evaluateAlerts(analytics, budgets);
          const jsonText = exportTelemetryJson({
            sessions: summaries,
            analytics,
            alerts,
            budgets,
          });
          sendText(res, 200, 'application/json; charset=utf-8', jsonText, {
            'Content-Disposition': 'attachment; filename="telemetry-export.json"',
            'Cache-Control': 'no-store',
          });
          return;
        }

        if (format === 'md' || format === 'markdown') {
          const analytics = computeAnalytics(store.getAllSessionsWithSteps());
          const budgets = await loadBudgets(budgetsPath);
          const alerts = evaluateAlerts(analytics, budgets);
          const mdText = exportTelemetryMarkdown({
            sessions: summaries,
            analytics,
            alerts,
          });
          sendText(res, 200, 'text/markdown; charset=utf-8', mdText, {
            'Content-Disposition': 'attachment; filename="telemetry-report.md"',
            'Cache-Control': 'no-store',
          });
          return;
        }

        sendJson(res, 400, { error: `Unsupported export format: ${format}` });
        return;
      }

      // Static UI assets
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        const served = await serveStaticFile(res, publicDir, pathname);
        if (served) return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const status = err && Number.isInteger(err.statusCode) ? err.statusCode : 500;
      if (!res.headersSent) {
        sendJson(res, status, { error: err?.message || 'Internal server error' });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };
}
