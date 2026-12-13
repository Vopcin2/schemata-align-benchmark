# Architecture

## Overview

This Node.js 22 ESM application indexes agent transcript files (`transcript.jsonl`), computes token analytics, persists token and cost budgets, compares sessions, exports filtered reports, and serves a REST API. The application uses zero external dependencies.

## Module Layout

```text
medium-control/
├── package.json          # ESM manifest ("type": "module") and test script
├── ARCHITECTURE.md       # Module layout, contracts, and data flow
├── bin/
│   └── cli.mjs           # CLI parser and command runner (scan, summary, alerts, compare, serve)
├── src/
│   ├── parser.mjs        # Pure transcript.jsonl line parser and session metrics calculator
│   ├── store.mjs         # File-backed incremental JSON index keyed by mtimeMs
│   ├── budgets.mjs       # Persisted budget store, budget validator, and model cost estimator
│   ├── analytics.mjs     # Summary aggregations, query filters, dynamic alerts, comparison, CSV export, table renderer
│   └── server.mjs        # Node.js http REST server factory and route handlers
└── test/
    ├── parser.test.mjs   # Unit tests for parser edge cases and fixture transcripts
    ├── store.test.mjs    # Unit tests for incremental mtimeMs cache and pruning
    ├── budgets.test.mjs  # Unit tests for budget validation, persistence, cost calculation, and dynamic alerts
    ├── analytics.test.mjs# Unit tests for summary, filtering, sorting, alerts, compare, CSV export, and table output
    ├── server.test.mjs   # HTTP integration tests on port 0 (v1 and v2 routes)
    └── cli.test.mjs      # End-to-end CLI command tests (scan, summary, alerts, compare, serve)
```

## Module Contracts

### `src/parser.mjs`

- `parseTranscriptContent(id, content)` parses newline-delimited JSON records and returns one session object:
  - `id`: conversation directory name.
  - `turns`: count of `PLANNER_RESPONSE` records.
  - `input_tokens`, `cache_read_tokens`, `output_tokens`: token sums across `PLANNER_RESPONSE` records.
  - `total_tokens`: sum of `input_tokens`, `cache_read_tokens`, and `output_tokens`.
  - `cache_hit_ratio`: `cache_read_tokens / (input_tokens + cache_read_tokens)` rounded to 4 decimal places (`0` when denominator is `0`).
  - `models`: sorted array of unique model names from `PLANNER_RESPONSE` records.
  - `skipped_lines`: count of non-empty lines that fail JSON parsing or do not parse to objects.
  - `duration_sec`: elapsed seconds between the first and last valid `created_at` timestamps (`0` when fewer than 2 timestamps exist).
  - `created_at`: earliest valid `created_at` timestamp string, or `null` for empty files.
  - `steps`: ordered array of `PLANNER_RESPONSE` objects with normalized token counts and `total_tokens`.
- `parseTranscriptFile(id, filePath)` reads a transcript file as UTF-8 and calls `parseTranscriptContent`.

### `src/store.mjs`

- `DEFAULT_STORE_PATH` points to `.telemetry-index.json` inside the project root directory.
- `discoverTranscripts(brainRoot)` scans `<brainRoot>/<id>/.system_generated/logs/transcript.jsonl` and returns sorted `{ id, filePath }` entries.
- `TelemetryStore({ root, storePath })` manages the persistent JSON index:
  - `load()` reads the existing index file from disk when present.
  - `scan({ force })` stats each transcript file, skips re-parsing when `filePath` and `mtimeMs` match the stored entry, parses new or changed files, removes deleted entries, and saves the index file.
  - `save()` writes the index JSON file safely with a temporary file and rename.
  - `getSessions()` returns all indexed sessions sorted by `id`.
  - `getSession(id)` returns one full session with `steps`, or `null`.

### `src/budgets.mjs`

- `deriveBudgetPath(storePath)` returns the sibling `budgets.json` file path in the same directory as `storePath`.
- `MODEL_PRICING` and `DEFAULT_MODEL_PRICING` define USD rates per 1M tokens for `input`, `cache_read`, and `output` tokens.
- `getSessionModelUsage(session)` aggregates per-model token counts and estimated USD cost across session steps.
- `estimateSessionCostUsd(session)` returns the total estimated USD cost for one session.
- `validateBudgets(input)` validates and normalizes `{ globalMaxTokens?, globalMaxCostUsd?, perModel?: { [model]: { maxTokens?, maxCostUsd? } } }`, throwing `RangeError` for invalid types or negative numbers.
- `BudgetStore({ budgetPath, storePath })` reads and writes `budgets.json` safely with a temporary file and rename:
  - `load()` and `get()` read persisted budgets from disk (default `{ perModel: {} }` when absent).
  - `save(input)` validates, persists, and returns normalized budgets.

### `src/analytics.mjs`

- `DEFAULT_MAX_TOKENS` equals `150000`.
- `VALID_SORT_FIELDS` contains `total_tokens`, `input_tokens`, `output_tokens`, `turns`, and `duration_sec`.
- `summarizeSessions(sessions)` calculates `{ totals, by_model, by_day }`. Model buckets aggregate per-step so multi-model sessions attribute tokens accurately. Day buckets group sessions by UTC date (`YYYY-MM-DD`).
- `querySessions(sessions, { model, minTokens, sort, order })` filters by `model` and `minTokens`, sorts by an approved metric (descending by default), and strips `steps` for list responses.
- `evaluateAlerts(sessions, { maxTokens, budgets, explicitMaxTokens })` evaluates the global token threshold (`max_tokens`) plus persisted budget rules (`global_max_cost_usd`, `model_max_tokens`, and `model_max_cost_usd`), returning `{ alerts }`.
- `compareSessions(sessionA, sessionB)` returns `{ a, b, delta, pct_change }` where `delta[k] = a[k] - b[k]` for `input_tokens`, `cache_read_tokens`, `output_tokens`, `total_tokens`, `turns`, and `cache_hit_ratio`, and `pct_change` reports percentage differences for `input_tokens`, `cache_read_tokens`, `output_tokens`, `total_tokens`, and `turns` (`null` when baseline `b[k]` is `0` and `a[k]` is non-zero).
- `formatSessionsCsv(sessions)` serializes matching sessions as RFC-4180 CSV with a header row and 1 row per session.
- `formatSummaryTable(summary)` formats `{ totals, by_model, by_day }` as plain text tables.

### `src/server.mjs`

- `createTelemetryServer({ store, budgetStore, maxTokens })` returns a configured `http.Server` without binding a port.
- `startTelemetryServer({ root, storePath, port, host, maxTokens })` scans `root`, opens `BudgetStore` next to `storePath`, binds to `host:port` (default `127.0.0.1`), and returns `{ server, store, budgetStore, host, port, url, close }`.
- REST routes:
  - `GET /api/health` -> `200 { ok: true, sessions }`
  - `GET /api/sessions` (query: `model`, `minTokens`, `sort`, `order`) -> `200 { sessions }`
  - `GET /api/sessions/:id` -> `200 { session }` or `404`
  - `GET /api/summary` -> `200 { totals, by_model, by_day }`
  - `POST /api/reindex` -> `200 { ok: true, indexed, parsed, cached, removed }`
  - `GET /api/alerts` (query: `maxTokens`) -> `200 { alerts }` evaluated dynamically against defaults and persisted budgets
  - `GET /api/budgets` -> `200` persisted budget JSON
  - `POST /api/budgets` -> validates and persists budget JSON next to the index store, returning `200` saved budgets (or `400` on invalid payload)
  - `GET /api/compare?a=<id>&b=<id>` -> `200 { a, b, delta, pct_change }` (`400` if `a` or `b` is missing, `404` if either session is missing)
  - `GET /api/export?format=csv|json` (optional query: `model`, `minTokens`, `sort`, `order`) -> `200 text/csv` or `200 application/json` (`400` for unsupported format)

### `bin/cli.mjs`

- Parses CLI subcommands, positional arguments, and flags (`--root`, `--store`, `--format`, `--max-tokens`, `--port`).
- Commands:
  - `scan`: runs `store.scan()` and prints JSON `{ ok: true, indexed, parsed, cached, removed, store }`.
  - `summary`: runs `store.scan()`, computes summary, and prints JSON or plain text tables.
  - `alerts`: runs `store.scan()`, loads persisted budgets next to `--store`, evaluates alerts, and prints JSON `{ alerts }`.
  - `compare <a> <b>`: runs `store.scan()`, compares session `a` against session `b`, and prints JSON `{ a, b, delta, pct_change }`.
  - `serve`: runs `startTelemetryServer` on `127.0.0.1:<port>` and handles `SIGINT` and `SIGTERM`.

## Data Flow

1. Transcript files live under `<brainRoot>/<id>/.system_generated/logs/transcript.jsonl`.
2. `TelemetryStore.scan()` checks each file's `mtimeMs` against the saved JSON index at `--store`.
3. Unchanged files reuse cached session records; new or modified files go through `src/parser.mjs`.
4. `BudgetStore` persists budget rules in `budgets.json` next to the index file and reloads them dynamically for `GET /api/budgets`, `GET /api/alerts`, and CLI `alerts`.
5. `src/analytics.mjs` reads in-memory sessions from `TelemetryStore` and budget rules from `BudgetStore` to produce summaries, filtered lists, dynamic alerts, session comparisons, and CSV/JSON exports.
6. `bin/cli.mjs` and `src/server.mjs` call `TelemetryStore`, `BudgetStore`, and `src/analytics.mjs` to answer CLI commands and HTTP requests.
