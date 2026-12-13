import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
});

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req, { allowEmpty = false } = {}) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const err = new Error('Request payload too large.');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw.length === 0) {
    if (allowEmpty) return {};
    const err = new Error('Request body must be valid JSON.');
    err.statusCode = 400;
    throw err;
  }

  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Malformed JSON request body.');
    err.statusCode = 400;
    throw err;
  }
}

async function serveStaticFile(res, publicDir, pathname) {
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(relativePath);
  } catch {
    sendJson(res, 400, { error: 'Invalid URL encoding.' });
    return;
  }

  const resolvedPublic = path.resolve(publicDir);
  const fullPath = path.resolve(resolvedPublic, decodedPath);

  if (
    fullPath !== resolvedPublic &&
    !fullPath.startsWith(`${resolvedPublic}${path.sep}`)
  ) {
    sendJson(res, 403, { error: 'Forbidden path.' });
    return;
  }

  try {
    const stats = await fs.stat(fullPath);
    if (!stats.isFile()) {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    const content = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
      'Content-Length': content.length,
    });
    res.end(content);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    throw err;
  }
}

export function createTelemetryServer(service, { publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, service.getHealth());
        return;
      }

      if (pathname === '/api/sessions' && method === 'GET') {
        const query = {
          model: url.searchParams.get('model') ?? undefined,
          minTokens: url.searchParams.get('minTokens') ?? undefined,
          search: url.searchParams.get('search') ?? undefined,
          sort: url.searchParams.get('sort') ?? undefined,
          order: url.searchParams.get('order') ?? undefined,
        };
        sendJson(res, 200, { sessions: service.listSessions(query) });
        return;
      }

      if (pathname.startsWith('/api/sessions/') && method === 'GET') {
        const rawId = pathname.slice('/api/sessions/'.length);
        let sessionId;
        try {
          sessionId = decodeURIComponent(rawId);
        } catch {
          sendJson(res, 400, { error: 'Invalid session ID encoding.' });
          return;
        }
        if (!sessionId || sessionId.includes('/')) {
          sendJson(res, 404, { error: 'Session not found.' });
          return;
        }
        const session = service.getSession(sessionId);
        if (!session) {
          sendJson(res, 404, { error: 'Session not found.' });
          return;
        }
        sendJson(res, 200, { session });
        return;
      }

      if (pathname === '/api/analytics' && method === 'GET') {
        sendJson(res, 200, service.getAnalytics());
        return;
      }

      if (pathname === '/api/reindex' && method === 'POST') {
        const body = await readJsonBody(req, { allowEmpty: true });
        const result = await service.reindex({ force: body?.force === true });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/alerts' && method === 'GET') {
        sendJson(res, 200, { alerts: service.getAlerts() });
        return;
      }

      if (pathname === '/api/budgets' && method === 'GET') {
        sendJson(res, 200, service.getBudgets());
        return;
      }

      if (pathname === '/api/budgets' && method === 'POST') {
        const body = await readJsonBody(req, { allowEmpty: false });
        const saved = await service.saveBudgets(body);
        sendJson(res, 200, saved);
        return;
      }

      if (pathname === '/api/compare/groups' && method === 'POST') {
        const body = await readJsonBody(req, { allowEmpty: false });
        const result = service.compareGroups(body?.groups);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/export' && method === 'GET') {
        const format = url.searchParams.get('format') || 'json';
        const query = {
          model: url.searchParams.get('model') ?? undefined,
          minTokens: url.searchParams.get('minTokens') ?? undefined,
          search: url.searchParams.get('search') ?? undefined,
          sort: url.searchParams.get('sort') ?? undefined,
          order: url.searchParams.get('order') ?? undefined,
        };
        const exported = service.exportData(format, query);
        const bodyBuf = Buffer.from(exported.body, 'utf8');
        res.writeHead(200, {
          'Content-Type': exported.contentType,
          'Content-Disposition': `attachment; filename="${exported.filename}"`,
          'Cache-Control': 'no-store',
          'Content-Length': bodyBuf.length,
        });
        res.end(bodyBuf);
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        const health = service.getHealth();
        service.sseHub.addClient(req, res, {
          sessions: health.sessions,
          updatedAt: health.updatedAt,
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        await serveStaticFile(res, publicDir, pathname);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (err) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (!res.headersSent) {
        sendJson(res, statusCode, {
          error: err?.message || 'Internal server error.',
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  server.on('close', () => {
    service.close();
  });

  return server;
}
