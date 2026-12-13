import http from 'node:http';
import { DEFAULT_MAX_TOKENS } from './analytics.mjs';
import { BudgetStore } from './budgets.mjs';
import { createRouter } from './routes.mjs';

export function createServer({
  store,
  budgetStore = new BudgetStore({ storePath: store.storePath }),
  defaultMaxTokens = DEFAULT_MAX_TOKENS,
}) {
  const router = createRouter({ store, budgetStore, defaultMaxTokens });
  return http.createServer(router);
}

export function startServer({
  store,
  budgetStore = new BudgetStore({ storePath: store.storePath }),
  port = 0,
  host = '127.0.0.1',
  defaultMaxTokens = DEFAULT_MAX_TOKENS,
}) {
  const server = createServer({ store, budgetStore, defaultMaxTokens });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        server,
        host,
        port: boundPort,
        url: `http://${host}:${boundPort}`,
      });
    });
  });
}
