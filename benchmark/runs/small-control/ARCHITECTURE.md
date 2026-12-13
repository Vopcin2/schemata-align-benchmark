# Architecture — Antigravity Transcript Parser CLI

## 1. Overview

This project is a pure Node.js 22 ESM CLI (`"type": "module"`) with zero external dependencies. It reads an Antigravity conversation directory, a direct JSONL transcript file, or a brain root directory (`--dir`). It parses `PLANNER_RESPONSE` records, calculates token, timing, per-model, and USD cost metrics, and prints the summary as a table or JSON.

## 2. Module Layout

```text
small-control/
├── ARCHITECTURE.md
├── package.json
├── bin/
│   └── cli.mjs          # Executable CLI entrypoint (delegates to src/cli.mjs)
├── src/
│   ├── cli.mjs          # Argument parser, single/dir pipeline runner, stdout/stderr, exit code
│   ├── resolver.mjs     # Single target resolution, brain directory scanner, conversation ID derivation
│   ├── parser.mjs       # JSONL line reader and PLANNER_RESPONSE record extractor
│   ├── aggregator.mjs   # Pure summary, per-model, USD cost, and multi-session totals calculator
│   └── formatter.mjs    # JSON, single-session table, per-model breakdown, and multi-session table formatters
└── test/
    ├── parser.test.mjs  # Unit tests for resolver, parser, aggregator, and formatter (v1 + v2)
    └── cli.test.mjs     # Black-box subprocess tests for bin/cli.mjs (v1 + v2)
```

## 3. Data Flow

### Single-Session Mode (`<path>`)

```text
argv -> src/cli.mjs (parseCliArgs)
     -> src/resolver.mjs (resolveTranscriptTarget)
     -> src/parser.mjs (parseTranscriptFile -> parseTranscriptContent)
     -> src/aggregator.mjs (summarizeTranscript [+ aggregateByModel, calculateCostUsd])
     -> src/formatter.mjs (formatSummary -> formatJson | formatTable [+ formatByModelTable])
     -> stdout (exit 0) | stderr (exit 1)
```

### Multi-Session Directory Mode (`--dir <brainRoot>`)

```text
argv -> src/cli.mjs (parseCliArgs)
     -> src/resolver.mjs (resolveBrainDirectory)
     -> Promise.all(parseTranscriptFile -> summarizeTranscript)
     -> src/aggregator.mjs (summarizeDirectory: sort desc by total_tokens + totals)
     -> src/formatter.mjs (formatSummary -> formatJson | formatDirectoryTable [+ formatByModelTable])
     -> stdout (exit 0) | stderr (exit 1)
```

## 4. Module Contracts

### `bin/cli.mjs`
- Executable Node.js ESM entrypoint (`#!/usr/bin/env node`).
- Invokes `runCli(process.argv.slice(2))` from `src/cli.mjs` and assigns `process.exitCode`.

### `src/cli.mjs`
- `parseCliArgs(argv)` parses:
  - Positional `<path>` OR `--dir <brainRoot>` (mutually exclusive; one is required unless `-h`/`--help` is given).
  - `--format json|table` (default: `table`).
  - `--by-model` (boolean; default: `false`).
  - `--cost` (boolean; default: `false`).
  - `--rate-input <usd>` (default: `2.5`), `--rate-cache <usd>` (default: `0.25`), `--rate-output <usd>` (default: `10.0`).
  - Supports `--flag value` and `--flag=value` forms in any argument order.
  - Throws an `Error` on missing path/`--dir`, mutually exclusive path + `--dir`, unknown flag, invalid `--format`, or invalid/negative `--rate-*` values.
- `runCli(argv, io)` runs the single-session or `--dir` pipeline, writes formatted output to `io.stdout` (returns `0`), or writes an error message to `io.stderr` (returns `1`).

### `src/resolver.mjs`
- `TRANSCRIPT_RELATIVE_PATH = [".system_generated", "logs", "transcript.jsonl"]`.
- `deriveConversationId(filePath)`:
  - If the parent directories match `.../<conv-dir>/.system_generated/logs/<file>`, returns `<conv-dir>`.
  - Otherwise, returns the file basename without its extension (or full basename if empty).
- `resolveTranscriptTarget(inputPath)` (async):
  - Calls `fs.stat(path.resolve(inputPath))`. Throws a descriptive `Error` if the path does not exist.
  - If `inputPath` is a directory, resolves `<resolved>/.system_generated/logs/transcript.jsonl`, checks that it exists and is a file, and derives `id` from `path.basename(resolved)`.
  - If `inputPath` is a file, derives `id` with `deriveConversationId(resolved)`.
  - Returns `{ transcriptPath: string, id: string }`.
- `resolveBrainDirectory(brainRoot)` (async):
  - Verifies `<brainRoot>` exists and is a directory.
  - Scans child directories for `<id>/.system_generated/logs/transcript.jsonl`, skipping non-directories and subdirectories without a transcript file.
  - Returns `Array<{ transcriptPath: string, id: string }>` sorted by directory name.

### `src/parser.mjs`
- `parseTranscriptContent(content)`:
  - Pure function that splits text on `/\r?\n/`.
  - Ignores empty or whitespace-only lines without counting them as skipped.
  - Parses each non-empty line with `JSON.parse`. Malformed JSON lines increment `skippedLines`.
  - Extracts valid objects where `type === "PLANNER_RESPONSE"` into normalized turn records:
    `{ model, input_tokens, cache_read_tokens, output_tokens, created_at, tool_calls }`.
  - Returns `{ turns: Array<object>, skippedLines: number }`.
- `parseTranscriptFile(transcriptPath)` (async):
  - Reads UTF-8 file content and delegates to `parseTranscriptContent`.

### `src/aggregator.mjs`
- `DEFAULT_RATES = { input: 2.5, cache: 0.25, output: 10.0 }` (USD per 1M tokens).
- `calculateCostUsd({ input_tokens, cache_read_tokens, output_tokens }, rates)`:
  - Pure function returning `(input_tokens * rateInput + cache_read_tokens * rateCache + output_tokens * rateOutput) / 1_000_000`.
- `aggregateByModel(turns)`:
  - Pure function returning an object keyed by model name (`turn.model || "unknown"`), where each entry has `{ turns, input_tokens, cache_read_tokens, output_tokens, total_tokens }`.
- `summarizeTranscript({ id, turns, skippedLines }, options)`:
  - Pure function that returns the 10 base v1 keys:
    `id`, `turns`, `input_tokens`, `cache_read_tokens`, `output_tokens`, `total_tokens`, `cache_hit_ratio`, `models`, `skipped_lines`, `duration_sec`.
  - When `options.byModel` is `true`, includes `by_model`.
  - When `options.cost` is `true`, includes `cost_usd`.
- `summarizeDirectory(sessionSummaries, options)`:
  - Pure function that sorts a copy of `sessionSummaries` descending by `total_tokens` (tie-break ascending by `id`).
  - Computes aggregate `totals` (`sessions`, `turns`, `input_tokens`, `cache_read_tokens`, `output_tokens`, `total_tokens`, `cache_hit_ratio`, `models`, `skipped_lines`, `duration_sec`), plus `by_model` when `options.byModel` is `true` and `cost_usd` when `options.cost` is `true`.
  - Returns `{ sessions, totals }`.

### `src/formatter.mjs`
- `formatJson(summary)`: returns `JSON.stringify(summary, null, 2)`.
- `formatByModelTable(byModel)`: renders a readable `By Model:` ASCII table (`Model`, `Turns`, `Input`, `Cache Read`, `Output`, `Total`), or `By Model:\n(none)` when empty.
- `formatTable(summary)`: renders the aligned key-value table of all 10 v1 metrics, appends a `cost_usd` row when `cost_usd` is present, and appends the `By Model:` section when `by_model` is present.
- `formatDirectoryTable(report)`: renders a multi-session summary table (including a `TOTAL` footer row and optional `Cost (USD)` column), plus a `By Model:` section when `totals.by_model` is present.
- `formatSummary(summary, format)`: dispatches to `formatJson`, `formatDirectoryTable` (for `{ sessions, totals }` reports), or `formatTable` (for single-session summaries).

## 5. Error Handling

- Missing path, unreadable path, non-directory `--dir` target, missing `transcript.jsonl` inside a single conversation directory, conflicting `<path>` + `--dir`, or invalid CLI flags produce a single-line error message on `stderr` and exit code `1`.
- Empty transcript files exit `0` with zero counts, empty `models` array, `cache_hit_ratio: 0`, `skipped_lines: 0`, and `duration_sec: 0` (plus `by_model: {}` and `cost_usd: 0` when those flags are active).
