# Architecture — Antigravity Token & Session Telemetry Studio (v2)

This document describes the module layout, data flow, and black-box contracts for the Antigravity Token & Session Telemetry Studio.

## 1. System Goals

- Parse Antigravity JSONL session transcripts safely, including empty files, multi-model sessions, truncated fields, and corrupted lines.
- Maintain an incremental, mtime-keyed, file-backed JSON index and persisted budget config with zero external dependencies.
- Calculate per-model USD costs, cache hit rates, cache savings, analytics rollups, and A/B session group comparisons with deltas.
- Export telemetry in CSV, JSON, and Markdown formats, and serve a local HTTP API, SSE event stream, CLI, and dark-mode browser dashboard with an A/B Comparison view.

## 2. Module Layout

```text
large-control/
├── package.json              # Pure Node.js 22 ESM package ("type": "module")
├── ARCHITECTURE.md           # Architecture and contract reference
├── bin/
│   └── cli.mjs               # CLI entrypoint: serve, scan, summary, alerts, compare-groups
├── src/
│   ├── config.mjs            # CLI argument parser (--port, --host, --root, --store, --spec, --out, --json)
│   ├── parser.mjs            # Transcript discovery and resilient JSONL parser
│   ├── pricing.mjs           # Per-model USD pricing table and cost calculator
│   ├── store.mjs             # Incremental mtime-keyed JSON index and budget store
│   ├── analytics.mjs         # Rollups (totals, by_model, by_day, cache_distribution) and session queries
│   ├── compare.mjs           # A/B session group validation, aggregation, and delta computation
│   ├── alerts.mjs            # Budget validation and threshold evaluation engine
│   ├── exporter.mjs          # RFC 4180 CSV, structured JSON, telemetry Markdown, and A/B comparison Markdown exporters
│   ├── sse.mjs               # SSE client registry, connected greeting, and broadcast hub
│   ├── service.mjs           # High-level TelemetryService facade
│   └── server.mjs            # Node http.Server router, API handlers, and static asset server
├── public/
│   ├── index.html            # Dark-mode Telemetry Studio dashboard (Overview & A/B Comparison tabs)
│   ├── styles/
│   │   └── main.css          # Studio theme, KPI grid, charts, table, drawer, tabs, and A/B comparison styles
│   └── js/
│       ├── api.js            # Fetch and EventSource client wrapper (including POST /api/compare/groups)
│       ├── formatters.js     # Pure DOM-free formatting and comparison Markdown helpers
│       ├── charts.js         # Pure inline SVG chart renderers (including side-by-side group token bars)
│       └── app.js            # Interactive dashboard controller, A/B comparison view, and live SSE refresh
└── test/
    ├── parser.test.mjs
    ├── pricing-analytics.test.mjs
    ├── budgets-alerts.test.mjs
    ├── compare-and-export.test.mjs
    ├── http-api.test.mjs
    ├── sse.test.mjs
    └── cli-and-helpers.test.mjs
```

## 3. Data Flow

1. **Discovery & Parsing (`src/parser.mjs`)**:
   - `discoverTranscripts(rootDir)` inspects subdirectories of `rootDir` for `.system_generated/logs/transcript.jsonl` (or fallback `transcript.jsonl`).
   - `parseTranscriptFile(sessionId, filePath)` reads UTF-8 lines, skips malformed JSON lines while incrementing `corruptedLines`, normalizes each step, computes per-step costs through `src/pricing.mjs`, and builds a normalized session record with `steps`.
2. **Incremental Persistence (`src/store.mjs`)**:
   - `TelemetryStore` reads and writes a single JSON store file at `--store <path>`.
   - Store schema: `{ version: 1, rootDir, updatedAt, budgets, files }`.
   - On `sync()`, each discovered transcript file is compared against `files[sessionId]` by `filePath`, `mtimeMs`, and `size`.
   - Unchanged files stay cached; new or modified files are parsed; deleted sessions are pruned.
   - Budget configs (`globalMaxTokens`, `globalMaxCostUsd`, `perModel`) persist inside the same store file.
3. **Analytics, Alerts, and Group Comparison (`src/analytics.mjs`, `src/alerts.mjs`, `src/compare.mjs`)**:
   - `computeAnalytics(sessions)` aggregates `totals`, `by_model` (per-step model attribution), `by_day` (`YYYY-MM-DD`), and `cache_distribution` (totals plus cache-rate histogram buckets).
   - `querySessions(sessions, filters)` applies `model`, `minTokens`, `search`, `sort`, and `order`.
   - `evaluateAlerts(analytics, budgets)` checks global and per-model token and USD cost limits and emits active breach alerts.
   - `compareGroups(sessions, groupsSpec)` validates at least 2 groups (`{ name, sessionIds }`), aggregates per-group counts (`sessions_count`, `turns`, `input_tokens`, `cache_read_tokens`, `output_tokens`, `total_tokens`, `cost_usd`, `cache_hit_ratio`), and computes `deltas` comparing `groups[1]` vs `groups[0]` (`diff` and `pct_change`).
4. **Exporters (`src/exporter.mjs`)**:
   - `exportSessionsCsv(sessions)` writes RFC 4180 CSV with header row.
   - `exportTelemetryJson({ analytics, alerts, sessions })` serializes structured telemetry JSON.
   - `exportTelemetryMarkdown({ analytics, alerts, sessions })` generates a Markdown report with headings, global totals, per-model breakdown, and session summary rows (including session IDs).
   - `exportGroupComparisonMarkdown({ groups, deltas })` generates a Markdown report with all group names, group aggregates, delta table, and group session lists.
5. **Service, HTTP, and SSE (`src/service.mjs`, `src/server.mjs`, `src/sse.mjs`)**:
   - `TelemetryService` binds `TelemetryStore`, analytics, group comparison, alerts, exporters, and `SseHub`.
   - `createTelemetryServer(service)` serves REST endpoints, SSE events, and static files under `public/` with strict path-traversal checks.
   - `POST /api/reindex` syncs the store and broadcasts an SSE `reindex` event to all open streams.
   - `POST /api/budgets` validates and saves budgets and broadcasts an SSE `budgets` event.
   - `POST /api/compare/groups` validates group specs and returns `{ groups, deltas }`.
6. **Frontend Dashboard (`public/`)**:
   - Provides `Overview` and `A/B Comparison` tabs.
   - `A/B Comparison` lets users name two session groups, toggle sessions into Group A and Group B, invoke `POST /api/compare/groups`, inspect side-by-side stacked token SVG bars and delta badges, and download a Markdown report (both comparison `.md` and full telemetry `/api/export?format=md`).

## 4. Contracts

### CLI (`bin/cli.mjs`)

- Default `--root`: `process.env.ANTIGRAVITY_BRAIN_DIR` or `C:\Users\conno\.gemini\antigravity\brain`.
- Default `--port`: `3840`.
- Commands:
  - `serve --port <n> [--root <dir>] [--store <path>] [--host <host>]`
  - `scan [--root <dir>] [--store <path>] [--json]`
  - `summary [--root <dir>] [--store <path>] [--json]`
  - `alerts [--root <dir>] [--store <path>] [--json]`
  - `compare-groups --spec <file.json> --root <brainRoot> [--store <path>] [--out <report.md>] [--json]`

### HTTP & SSE Endpoints

| Route | Response |
| :--- | :--- |
| `GET /` | `200 text/html; charset=utf-8` |
| `GET /styles/*`, `GET /js/*` | `200 text/css` or `text/javascript` |
| `GET /api/health` | `200 { ok: true, sessions, rootDir, storePath, updatedAt }` |
| `GET /api/sessions` | `200 { sessions: [...] }` with `model`, `minTokens`, `search`, `sort`, `order` |
| `GET /api/sessions/:id` | `200 { session: { ..., steps: [...] } }` or `404` |
| `GET /api/analytics` | `200 { totals, by_model, by_day, cache_distribution }` |
| `POST /api/reindex` | `200 { ok: true, indexed, updated, cached, removed }` + SSE `reindex` |
| `GET /api/alerts` | `200 { alerts: [...] }` |
| `GET /api/budgets` | `200 { globalMaxTokens, globalMaxCostUsd, perModel }` |
| `POST /api/budgets` | `200 { globalMaxTokens, globalMaxCostUsd, perModel }` or `400` |
| `POST /api/compare/groups` | `200 { groups: [...], deltas: { ... } }` or `400` if fewer than 2 groups / invalid |
| `GET /api/export?format=csv\|json\|md` | `200 text/csv`, `application/json`, or `text/markdown` (or `400` for unsupported format) |
| `GET /api/events` | `200 text/event-stream` (`connected`, `reindex`, `budgets` events) |
