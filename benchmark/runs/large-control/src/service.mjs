import { evaluateAlerts } from './alerts.mjs';
import { computeAnalytics, querySessions } from './analytics.mjs';
import { compareGroups } from './compare.mjs';
import {
  exportGroupComparisonMarkdown,
  exportSessionsCsv,
  exportTelemetryJson,
  exportTelemetryMarkdown,
} from './exporter.mjs';
import { SseHub } from './sse.mjs';
import { TelemetryStore } from './store.mjs';

export class TelemetryService {
  constructor({ rootDir, storePath, heartbeatMs = 25_000 }) {
    this.store = new TelemetryStore({ rootDir, storePath });
    this.sseHub = new SseHub({ heartbeatMs });
  }

  async init() {
    await this.store.load();
    return this.store.sync();
  }

  async reindex({ force = false } = {}) {
    const result = await this.store.sync({ force });
    const payload = {
      ok: true,
      indexed: result.total,
      updated: result.updated,
      cached: result.cached,
      removed: result.removed,
      updatedAt: result.updatedAt,
    };
    this.sseHub.broadcast('reindex', payload);
    return payload;
  }

  getHealth() {
    const meta = this.store.getMeta();
    return {
      ok: true,
      sessions: meta.sessions,
      rootDir: meta.rootDir,
      storePath: meta.storePath,
      updatedAt: meta.updatedAt,
    };
  }

  listSessions(query = {}) {
    return querySessions(this.store.getSessions(), query);
  }

  getSession(id) {
    return this.store.getSession(id);
  }

  getAnalytics() {
    return computeAnalytics(this.store.getSessions());
  }

  getBudgets() {
    return this.store.getBudgets();
  }

  async saveBudgets(nextBudgets) {
    const saved = await this.store.setBudgets(nextBudgets);
    const alerts = this.getAlerts();
    this.sseHub.broadcast('budgets', {
      budgets: saved,
      alertCount: alerts.length,
    });
    return saved;
  }

  getAlerts() {
    const analytics = this.getAnalytics();
    const budgets = this.store.getBudgets();
    return evaluateAlerts(analytics, budgets);
  }

  compareGroups(groupsSpec) {
    return compareGroups(this.store.getSessions(), groupsSpec);
  }

  exportGroupComparisonMarkdown(groupsSpec) {
    const comparison = this.compareGroups(groupsSpec);
    return {
      comparison,
      markdown: exportGroupComparisonMarkdown(comparison),
    };
  }

  exportData(format = 'json', query = {}) {
    const normalized = String(format || 'json').trim().toLowerCase();
    const sessions = this.listSessions(query);
    if (normalized === 'csv') {
      return {
        format: 'csv',
        contentType: 'text/csv; charset=utf-8',
        filename: 'telemetry-sessions.csv',
        body: exportSessionsCsv(sessions),
      };
    }
    if (normalized === 'json') {
      const analytics = this.getAnalytics();
      const alerts = evaluateAlerts(analytics, this.store.getBudgets());
      return {
        format: 'json',
        contentType: 'application/json; charset=utf-8',
        filename: 'telemetry-export.json',
        body: exportTelemetryJson({ analytics, alerts, sessions }),
      };
    }
    if (normalized === 'md' || normalized === 'markdown') {
      const analytics = this.getAnalytics();
      const alerts = evaluateAlerts(analytics, this.store.getBudgets());
      return {
        format: 'md',
        contentType: 'text/markdown; charset=utf-8',
        filename: 'telemetry-report.md',
        body: exportTelemetryMarkdown({ analytics, alerts, sessions }),
      };
    }
    const err = new Error(
      `Unsupported export format: "${format}". Use "csv", "json", or "md".`,
    );
    err.statusCode = 400;
    throw err;
  }

  close() {
    this.sseHub.closeAll();
  }
}
