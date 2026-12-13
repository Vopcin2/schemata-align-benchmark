# Schemata Align Benchmark Report

This report compares the `schemata-diagram-align` workflow against a Markdown (`ARCHITECTURE.md`) control workflow across 3 clean-room project sizes.
All 12 isolated subagent runs built tiers of **Antigravity Token & Session Telemetry Studio** on `Gemini 4 Neon (High)`.
Raw metrics come from locked conversation logs in [run_manifest.json](file:///F:/schemata-align-benchmark/benchmark/results/run_manifest.json), [metrics.json](file:///F:/schemata-align-benchmark/benchmark/results/metrics.json), and [grades.json](file:///F:/schemata-align-benchmark/benchmark/results/grades.json).

---

## 1. Executive Verdict

> [!IMPORTANT]
> **Bottom Line**: Across 1 build plus 1 fresh handoff, Schemata is **cost-neutral** today (`-0.03%` Small, `+0.81%` Medium, `+1.04%` Large in `1.0x / 0.1x / 4.0x` cost-equivalent units) despite a Phase 1 Windows daemon-restart bug.
> In **Phase 2 fresh handoffs**, Schemata cuts pre-edit discovery spend by **46.33%** on Medium and **23.26%** on Large, and cuts expensive `4.0x` output tokens across all 3 tiers (`-2.81%` to `-12.53%`).
> Use Schemata on Medium and Large multi-handoff projects, and fix the Windows `start` daemon lifecycle to unlock immediate net savings.

| Tier | Arm | Raw Tokens (P1 + P2) | Raw Delta | Cost-Equiv (`1/0.1/4`) | Cost-Equiv Delta | Output Tokens Delta | Wall Time (s) | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **Small** | Control | 1,273,909 | — | 450,207.1 | — | — | 367 | — |
| **Small** | Schemata | 1,261,974 | **-11,935 (-0.94%)** | 450,049.8 | **-157.3 (-0.03%)** | **-2.81%** | 364 | **Tie** (Rule 1 confirmed: no discovery gain) |
| **Medium** | Control | 1,571,999 | — | 571,934.0 | — | — | 487 | — |
| **Medium** | Schemata | 1,833,116 | **+261,117 (+16.61%)** | 576,557.6 | **+4,623.6 (+0.81%)** | **-12.53%** | 450 | **Near-Tie** (Skewed by 9 P1 restart turns) |
| **Large** | Control | 2,096,136 | — | 767,346.0 | — | — | 600 | — |
| **Large** | Schemata | 2,366,384 | **+270,248 (+12.89%)** | 775,355.6 | **+8,009.6 (+1.04%)** | **-9.34%** | 588 | **Near-Tie** (Skewed by 6 P1 restart turns) |

### Key Takeaways
- **Output Token Savings**: Schemata reduces `output_tokens` on every tier (`-2.81%` Small, `-12.53%` Medium, `-9.34%` Large) because agents author compact JSON specs instead of 8–9 KB Markdown docs.
- **Wall-Clock Speed**: Schemata finishes faster than Control on every tier (`-3s` Small, `-37s` Medium, `-12s` Large) across combined Phase 1 and Phase 2 runs.
- **Raw vs Cost-Equivalent Split**: Raw token totals weight cheap `0.1x` KV cache reads equally with `4.0x` outputs. Cost-equivalent units (`1.0x` input + `0.1x` cache + `4.0x` output) reflect actual billing impact.

---

## 2. Phase 1 Overhead vs. Phase 2 Savings Table

Phase 1 measures the initial build plus alignment setup tax.
Phase 2 measures a fresh subagent with zero shared history receiving a scope change.
`pre_edit_tokens` counts all tokens spent strictly before the first file write or file edit turn.

| Tier | Metric | Control | Schemata | Delta (Schemata - Control) | % Change |
|---|---|---:|---:|---:|---:|
| **Small** | Phase 1 Raw Tokens | 550,442 | 633,569 | +83,127 | +15.10% |
| **Small** | Phase 1 Cost-Equiv | 204,286.4 | 213,311.0 | +9,024.6 | +4.42% |
| **Small** | Phase 2 `pre_edit_tokens` (Raw) | 90,838 | 89,580 | -1,258 | -1.38% |
| **Small** | Phase 2 `pre_edit_tokens` (Cost-Equiv) | 53,034.7 | 59,010.9 | +5,976.2 | +11.27% |
| **Small** | Phase 2 `files_read_count` (Pre / Total) | 11 / 11 | 10 / 10 | -1 / -1 | -9.09% |
| **Small** | Phase 2 Total Raw / Cost-Equiv | 723,467 / 245,920.7 | 628,405 / 236,738.8 | -95,062 / -9,181.9 | **-13.14% / -3.73%** |
| **Medium** | Phase 1 Raw Tokens | 523,274 | 1,035,606* | +512,332* | +97.91%* |
| **Medium** | Phase 1 Cost-Equiv | 249,042.2 | 306,586.8* | +57,544.6* | +23.11%* |
| **Medium** | Phase 2 `pre_edit_tokens` (Raw) | 203,191 | 96,579 | **-106,612** | **-52.47%** |
| **Medium** | Phase 2 `pre_edit_tokens` (Cost-Equiv) | 97,349.5 | 52,251.3 | **-45,098.2** | **-46.33%** |
| **Medium** | Phase 2 `files_read_count` (Pre / Total) | 14 / 14 | 12 / 12 | **-2 / -2** | -14.29% |
| **Medium** | Phase 2 Total Raw / Cost-Equiv | 1,048,725 / 322,891.8 | 797,510 / 269,970.8 | **-251,215 / -52,921.0** | **-23.95% / -16.39%** |
| **Large** | Phase 1 Raw Tokens | 684,005 | 949,616* | +265,611* | +38.83%* |
| **Large** | Phase 1 Cost-Equiv | 377,003.0 | 395,864.9* | +18,861.9* | +5.00%* |
| **Large** | Phase 2 `pre_edit_tokens` (Raw) | 202,633 | 148,346 | **-54,287** | **-26.79%** |
| **Large** | Phase 2 `pre_edit_tokens` (Cost-Equiv) | 99,528.4 | 76,375.4 | **-23,153.0** | **-23.26%** |
| **Large** | Phase 2 `files_read_count` (Pre / Total) | 17 / 17 | 15 / 15 | **-2 / -2** | -11.76% |
| **Large** | Phase 2 Total Raw / Cost-Equiv | 1,412,131 / 390,343.0 | 1,416,768 / 379,490.7 | +4,637 / **-10,852.3** | +0.33% / **-2.78%** |

*\*Flagged in Section 4: Medium and Large Phase 1 Schemata runs incurred Windows daemon-restart noise.*

### Context Artifact Footprint (`ARCHITECTURE.md` vs `schemata_ctl.mjs summary`)

| Tier | Control `ARCHITECTURE.md` | Schemata `summary` Output | Size Reduction |
|---|---:|---:|---:|
| **Small** | 7,816 chars (~1,954 tokens) | 1,273 chars (~318 tokens) | **-83.7%** |
| **Medium** | 9,090 chars (~2,272 tokens) | 1,374 chars (~344 tokens) | **-84.9%** |
| **Large** | 8,378 chars (~2,094 tokens) | 2,397 chars (~599 tokens) | **-71.4%** |

---

## 3. Amortization Math

This table calculates how many Phase 2-style fresh-agent handoffs each tier needs to pay back the observed Phase 1 Schemata tax.
Formula: $\text{Handoffs to Break Even} = \frac{\text{Phase 1 Tax}}{\text{Phase 2 Saving per Handoff}}$.

| Tier | Phase 1 Raw Tax | Phase 2 Raw Saving | Raw Handoffs to Break Even | Phase 1 Cost-Equiv Tax | Phase 2 Cost-Equiv Saving | Cost-Equiv Handoffs to Break Even |
|---|---:|---:|---:|---:|---:|---:|
| **Small** | +83,127 | +95,062 | **0.87** (1 handoff) | +9,024.6 | +9,181.9 | **0.98** (1 handoff) |
| **Medium** | +512,332 | +251,215 | **2.04** (3 handoffs) | +57,544.6 | +52,921.0 | **1.09** (2 handoffs) |
| **Large** | +265,611 | -4,637 | **Never** (raw cache volume) | +18,861.9 | +10,852.3 | **1.74** (2 handoffs) |

### Interpretation
- **Observed today (with Windows daemon bug)**: Medium and Large break even on billed cost by **handoff #2**.
- **Small Rule 1 check**: Even though Small broke even in total turns, Phase 2 `pre_edit_tokens` cost-equiv was **+11.27% worse** for Schemata (`59,010.9` vs `53,034.7`). On small 3–6 file repos, agents read every file anyway, so Rule 1 ("Skip tiny tasks") remains correct.
- **Projected with Windows daemon fix**: Subtracting the pure Schemata server-restart turns measured in Section 4 removes 100% of the Phase 1 cost-equivalent tax across all 3 tiers.

---

## 4. Noise Audit and Black-Box Grades

### Black-Box Acceptance Scores (`results/grades.json`)

Every arm passed **100%** of internal `node --test` suites and **100%** of independent coordinator checks (**64 of 64 checks passed**).

| Tier | Arm | Files / LOC | Internal `node --test` | Black-Box Grade | Failed Commands (`transcript.jsonl`) | Noise Flag |
|---|---|---:|---:|---:|---:|---|
| **Small** | Control | 10 / 2,022 | 32 / 32 | **8 / 8** | 0 (P1: 0, P2: 0) | Clean |
| **Small** | Schemata | 13 / 2,052 | 22 / 22 | **8 / 8** | 1 (P1: 1, P2: 0) | **Flagged: P1 daemon kill** |
| **Medium** | Control | 14 / 2,720 | 32 / 32 | **12 / 12** | 1 (P1: 1, P2: 0) | Minor: 1 P1 unit-test fix |
| **Medium** | Schemata | 17 / 3,254 | 28 / 28 | **12 / 12** | 4 (P1: 3, P2: 1) | **Flagged: 9 P1 restart turns + 1 P2 test fix** |
| **Large** | Control | 28 / 7,251 | 20 / 20 | **12 / 12** | 0 (P1: 0, P2: 0) | Clean |
| **Large** | Schemata | 27 / 6,443 | 20 / 20 | **12 / 12** | 1 (P1: 1, P2: 0) | **Flagged: 6 P1 restart turns** |

### Forensic Root Cause of Phase 1 Schemata Noise

> [!WARNING]
> **Windows Job Object Bug in `schemata_ctl.mjs start`**: All 3 Schemata Phase 1 runs hit `"No Schemata instance running on port 809x."` after calling `start` in a normal `run_command` session.
> On Windows, tool-command teardown kills detached child `node server.mjs` processes unless the shell command runs with `IsDaemon: true`.

Exact token cost of pure Schemata recovery turns (turns containing only `schemata_ctl` / server-restart commands after the first failure):

| Run | Pure Recovery Turns | Recovery Raw Tokens | Recovery Cost-Equiv | Observed P1 Tax (Cost-Equiv) |
|---|---:|---:|---:|---:|
| `small-schemata-p1` | 3 | 105,893 | 23,913 | +9,024.6 |
| `medium-schemata-p1` | 9 | 471,561 | 80,906 | +57,544.6 |
| `large-schemata-p1` | 6 | 210,797 | 39,310 | +18,861.9 |

### Actionable Fixes to Maximize Schemata ROI
1. **Use file-only mode (`--doc` without `start`) for headless agent runs**: `schemata_ctl.mjs apply --doc <file>` and `summary --doc <file>` work directly on disk with zero live HTTP server process. Start the localhost server only when a human wants to view or edit in a browser.
2. **Start live servers with `IsDaemon: true`**: Update `SKILL.md` to instruct Windows agents to start `server.mjs` as a daemon task (or add a foreground `--foreground` flag to `schemata_ctl.mjs start`).
3. **Keep Rule 1 strict**: Skip Schemata on tiny projects where an agent reads all files in 1 turn. Use Schemata on Medium and Large multi-module repos with 2 or more handoffs.

---

## 5. Exported Schemata Diagrams

````carousel
![Small Tier Architecture Diagram](C:/Users/conno/.gemini/antigravity/brain/b4632e52-d79b-48c6-92b6-f0c790801176/small-diagram.svg)
<!-- slide -->
![Medium Tier Architecture Diagram](C:/Users/conno/.gemini/antigravity/brain/b4632e52-d79b-48c6-92b6-f0c790801176/medium-diagram.svg)
<!-- slide -->
![Large Tier Architecture Diagram](C:/Users/conno/.gemini/antigravity/brain/b4632e52-d79b-48c6-92b6-f0c790801176/large-diagram.svg)
````

---

## 6. Post-Fix Validation (3 Affected Phase 1 Runs Re-Tested)

We patched `schemata_ctl.mjs` and `SKILL.md` with file-only headless mode (`--doc`) and foreground daemon mode (`--foreground`) and re-ran only the 3 affected Phase 1 Schemata tests against the locked Control baselines.
All 3 runs finished with **0 failed commands** and **100% test pass rates** (`10/10` Small, `20/20` Medium, `19/19` Large).

| Tier | Pre-Fix P1 Turns -> Post-Fix | Pre-Fix P1 Raw -> Post-Fix (% Change) | Post-Fix Combined Raw vs Control | Post-Fix Combined Cost-Equiv vs Control | Post-Fix Break-Even (Cost-Equiv) |
|---|---:|---:|---:|---:|---|
| **Small** | 21 -> **12** (-9) | 633,569 -> **269,305** (**-57.49%**) | **-29.53%** | **-19.28%** | **Immediate Win (0 handoffs)** |
| **Medium** | 23 -> **14** (-9) | 1,035,606 -> **533,601** (**-48.47%**) | **-15.32%** | **-12.33%** | **Immediate Win (0 handoffs)** |
| **Large** | 23 -> **16** (-7) | 949,616 -> **768,722** (**-19.05%**) | +4.26% (was +12.89%) | +3.48%* | 3.46 handoffs* |

*\*Large Post-Fix P1 cut turns by 7, cut output tokens by `-11.75%` vs Control, and finished `31s` faster, but had a lower mid-run KV cache hit rate (`79.4%` vs `86.4%` Control) that added ~`62k` uncached input tokens.*
