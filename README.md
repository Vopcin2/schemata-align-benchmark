# Schemata Align Workflow Benchmark & Telemetry Studio

Empirical 3-tier A/B benchmark measuring token spend, discovery efficiency, and amortization for the `schemata-diagram-align` workflow against a Markdown (`ARCHITECTURE.md`) control workflow across 12 isolated `Gemini 4 Neon (High)` subagent runs.

## Deliverables

- **Executive PDF Report (7 Pages, Vector Charts & Diagrams)**: [`benchmark/results/Schemata_Align_Benchmark_Report.pdf`](benchmark/results/Schemata_Align_Benchmark_Report.pdf)
- **Markdown Report**: [`benchmark/results/benchmark_report.md`](benchmark/results/benchmark_report.md)
- **Locked Run Registry & Raw Data**: [`benchmark/results/run_manifest.json`](benchmark/results/run_manifest.json), [`benchmark/results/metrics.json`](benchmark/results/metrics.json), [`benchmark/results/grades.json`](benchmark/results/grades.json)
- **Reproducible Harness, Fixtures & PDF Generator**: [`benchmark/harness/`](benchmark/harness/)
- **All 6 Clean-Room Benchmark Builds (Small, Medium, Large x Control & Schemata)**: [`benchmark/runs/`](benchmark/runs/)
- **Promoted Application — Antigravity Token & Session Telemetry Studio**: [`ag-telemetry-studio/`](ag-telemetry-studio/)

## Headline Results

| Tier | Combined Raw Delta | Combined Cost-Equiv Delta (`1 / 0.1 / 4`) | Phase 2 Pre-Edit Cost-Equiv Delta | Output Token Delta (`4x`) | Cost-Equiv Break-Even | Black-Box Grade |
|---|---:|---:|---:|---:|---:|---:|
| **Small** | -0.94% | -0.03% | +11.27% (Rule 1 confirmed) | -2.81% | 0.98 handoffs | 8/8 vs 8/8 |
| **Medium** | +16.61%* | +0.81%* | **-46.33%** | **-12.53%** | **1.09 handoffs** | 12/12 vs 12/12 |
| **Large** | +12.89%* | +1.04%* | **-23.26%** | **-9.34%** | **1.74 handoffs** | 12/12 vs 12/12 |

*\*Phase 1 Schemata totals include Windows Job Object server-teardown recovery turns (3 turns Small, 9 turns Medium, 6 turns Large) documented in the Noise Audit.*

## Run the Telemetry Studio

```powershell
cd ag-telemetry-studio
node bin/cli.mjs serve --port 3840
```

Open `http://localhost:3840` to inspect local Antigravity `transcript.jsonl` logs, cache hit rates, per-step timelines, budget alerts, and A/B group comparisons.
