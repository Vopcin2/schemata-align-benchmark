import http from 'node:http';
import { DEFAULT_HOST, DEFAULT_PORT, resolveBudgetsPath, resolveRootDir, resolveStorePath } from '../config/defaults.mjs';
import { TelemetryStore } from '../core/store.mjs';
import { createRouter } from './router.mjs';
import { SseHub } from './sse.mjs';

/**
 * Create a self-contained HTTP + SSE Telemetry Studio server instance.
 */
export async function createTelemetryServer(options = {}) {
  const rootDir = resolveRootDir(options.rootDir);
  const storePath = resolveStorePath(options.storePath);
  const budgetsPath = resolveBudgetsPath(options.budgetsPath, storePath);

  const store = new TelemetryStore({ rootDir, storePath });
  if (options.initialSync !== false) {
    await store.sync();
  } else {
    await store.load();
  }

  const sse = new SseHub();
  const router = createRouter({
    store,
    budgetsPath,
    sse,
    publicDir: options.publicDir,
  });

  const server = http.createServer(router);

  async function listen(port = DEFAULT_PORT, host = DEFAULT_HOST) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    return {
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}`,
    };
  }

  async function close() {
    sse.closeAll();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    if (!server.listening) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  return {
    server,
    store,
    sse,
    rootDir,
    storePath,
    budgetsPath,
    listen,
    close,
  };
}
