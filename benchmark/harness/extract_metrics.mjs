#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const BRAIN_ROOT = 'C:/Users/conno/.gemini/antigravity/brain';
const MANIFEST_PATH = 'F:/schemata-align-benchmark/benchmark/results/run_manifest.json';
const OUT_PATH = 'F:/schemata-align-benchmark/benchmark/results/metrics.json';

const EDIT_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

const READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'list_dir',
  'find_by_name',
  'grep_search',
]);

function getToolName(call) {
  if (!call) return '';
  if (typeof call === 'string') return call;
  return String(call.name || call.tool_name || call.function?.name || '');
}

function getToolPath(call) {
  if (!call || typeof call !== 'object') return '';
  const args = call.args || call.arguments || {};
  return String(args.Path || args.path || args.TargetFile || '');
}

function isDocOrSpecPath(filePath) {
  return /(?:ARCHITECTURE\.md|schemata\.spec\.json|diagram\.schemata\.json)$/i.test(filePath);
}

function billedEquiv(input, cacheRead, output) {
  return Number((input * 1.0 + cacheRead * 0.1 + output * 4.0).toFixed(1));
}

function parseTranscript(conversationId, cutoffIso = null) {
  const file = path.join(BRAIN_ROOT, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(file)) {
    throw new Error(`Transcript not found for conversation ${conversationId}: ${file}`);
  }
  const cutoffMs = cutoffIso ? Date.parse(cutoffIso) : null;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let turns = 0;
  let toolCalls = 0;
  let failedCommands = 0;
  let errorSteps = 0;

  let seenFirstEdit = false;
  let preEditTurns = 0;
  let preEditInput = 0;
  let preEditCache = 0;
  let preEditOutput = 0;
  let filesReadPreEdit = 0;
  let filesReadTotal = 0;

  let seenFirstCodeEdit = false;
  let preCodeEditInput = 0;
  let preCodeEditCache = 0;
  let preCodeEditOutput = 0;

  const models = new Set();
  const timestamps = [];

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.created_at) {
      const t = Date.parse(obj.created_at);
      if (!Number.isNaN(t)) {
        if (cutoffMs !== null && t > cutoffMs) continue;
        timestamps.push(t);
      }
    }
    if (obj.status === 'ERROR' || obj.status === 'FAILED') {
      errorSteps += 1;
    }
    if (obj.type === 'GENERIC' && typeof obj.content === 'string') {
      const m = obj.content.match(/Command exited with code (\d+)/);
      if (m && Number(m[1]) !== 0) {
        failedCommands += 1;
      }
    }
    if (obj.type === 'PLANNER_RESPONSE') {
      turns += 1;
      const turnIn = Number(obj.input_tokens || 0);
      const turnCache = Number(obj.cache_read_tokens || 0);
      const turnOut = Number(obj.output_tokens || 0);

      inputTokens += turnIn;
      cacheReadTokens += turnCache;
      outputTokens += turnOut;
      if (obj.model) models.add(obj.model);

      const calls = Array.isArray(obj.tool_calls) ? obj.tool_calls : [];
      toolCalls += calls.length;

      let turnHasEdit = false;
      let turnHasCodeEdit = false;
      let turnReadCount = 0;
      for (const c of calls) {
        const name = getToolName(c);
        if (EDIT_TOOLS.has(name)) {
          turnHasEdit = true;
          if (!isDocOrSpecPath(getToolPath(c))) {
            turnHasCodeEdit = true;
          }
        }
        if (READ_TOOLS.has(name)) turnReadCount += 1;
      }

      filesReadTotal += turnReadCount;

      if (!seenFirstEdit) {
        if (turnHasEdit) {
          seenFirstEdit = true;
        } else {
          preEditTurns += 1;
          preEditInput += turnIn;
          preEditCache += turnCache;
          preEditOutput += turnOut;
          filesReadPreEdit += turnReadCount;
        }
      }

      if (!seenFirstCodeEdit) {
        if (turnHasCodeEdit) {
          seenFirstCodeEdit = true;
        } else {
          preCodeEditInput += turnIn;
          preCodeEditCache += turnCache;
          preCodeEditOutput += turnOut;
        }
      }
    }
  }

  const totalPrompt = inputTokens + cacheReadTokens;
  const totalTokens = totalPrompt + outputTokens;
  const cacheHitRatio = totalPrompt > 0 ? Number((cacheReadTokens / totalPrompt).toFixed(4)) : 0;
  const durationSec =
    timestamps.length >= 2
      ? Number(((Math.max(...timestamps) - Math.min(...timestamps)) / 1000).toFixed(1))
      : 0;

  return {
    conversationId,
    turns,
    tool_calls: toolCalls,
    failed_commands: failedCommands,
    error_steps: errorSteps,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cache_hit_ratio: cacheHitRatio,
    billed_equiv_tokens: billedEquiv(inputTokens, cacheReadTokens, outputTokens),
    pre_edit_tokens: {
      turns: preEditTurns,
      input_tokens: preEditInput,
      cache_read_tokens: preEditCache,
      output_tokens: preEditOutput,
      total_tokens: preEditInput + preEditCache + preEditOutput,
      billed_equiv_tokens: billedEquiv(preEditInput, preEditCache, preEditOutput),
    },
    pre_code_edit_tokens: {
      total_tokens: preCodeEditInput + preCodeEditCache + preCodeEditOutput,
      billed_equiv_tokens: billedEquiv(preCodeEditInput, preCodeEditCache, preCodeEditOutput),
    },
    files_read_count: {
      pre_edit: filesReadPreEdit,
      total: filesReadTotal,
    },
    duration_sec: durationSec,
    models: [...models],
  };
}

function countWorkspace(dir) {
  if (!dir || !fs.existsSync(dir)) return { files: 0, loc: 0 };
  let files = 0;
  let loc = 0;
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else {
        files += 1;
        if (/\.(mjs|js|ts|css|html|json|md|svg|mmd)$/i.test(ent.name)) {
          const text = fs.readFileSync(full, 'utf8');
          loc += text.split(/\r?\n/).length;
        }
      }
    }
  };
  walk(dir);
  return { files, loc };
}

function sumPhases(p1, p2) {
  const input_tokens = p1.input_tokens + p2.input_tokens;
  const cache_read_tokens = p1.cache_read_tokens + p2.cache_read_tokens;
  const output_tokens = p1.output_tokens + p2.output_tokens;
  const total_tokens = p1.total_tokens + p2.total_tokens;
  const totalPrompt = input_tokens + cache_read_tokens;
  return {
    turns: p1.turns + p2.turns,
    tool_calls: p1.tool_calls + p2.tool_calls,
    failed_commands: p1.failed_commands + p2.failed_commands,
    error_steps: p1.error_steps + p2.error_steps,
    input_tokens,
    cache_read_tokens,
    output_tokens,
    total_tokens,
    cache_hit_ratio: totalPrompt > 0 ? Number((cache_read_tokens / totalPrompt).toFixed(4)) : 0,
    billed_equiv_tokens: billedEquiv(input_tokens, cache_read_tokens, output_tokens),
    duration_sec: Number((p1.duration_sec + p2.duration_sec).toFixed(1)),
  };
}

function pctDelta(schemata, control) {
  if (!control) return 0;
  return Number((((schemata - control) / control) * 100).toFixed(2));
}

function computeAmortization(phase1Tax, phase2Saving) {
  if (phase1Tax <= 0) {
    return { status: 'immediate_win', handoffs_to_breakeven: 0 };
  }
  if (phase2Saving <= 0) {
    return { status: 'never_breaks_even', handoffs_to_breakeven: null };
  }
  return {
    status: 'amortizes',
    handoffs_to_breakeven: Number((phase1Tax / phase2Saving).toFixed(2)),
  };
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const runs = manifest.runs || {};
const postFixRuns = manifest.postFixRuns || {};
const report = { generatedAt: new Date().toISOString(), tiers: {}, postFix: {} };

for (const tierName of ['small', 'medium', 'large']) {
  const c1Key = `${tierName}-control-p1`;
  const c2Key = `${tierName}-control-p2`;
  const s1Key = `${tierName}-schemata-p1`;
  const s2Key = `${tierName}-schemata-p2`;
  if (!runs[c1Key] || !runs[c2Key] || !runs[s1Key] || !runs[s2Key]) continue;

  const c1 = parseTranscript(runs[c1Key].conversationId, runs[c1Key].cutoffIso);
  const c2 = parseTranscript(runs[c2Key].conversationId, runs[c2Key].cutoffIso);
  const s1 = parseTranscript(runs[s1Key].conversationId, runs[s1Key].cutoffIso);
  const s2 = parseTranscript(runs[s2Key].conversationId, runs[s2Key].cutoffIso);
  const cTotal = sumPhases(c1, c2);
  const sTotal = sumPhases(s1, s2);

  const p1RawTax = s1.total_tokens - c1.total_tokens;
  const p2RawSaving = c2.total_tokens - s2.total_tokens;
  const p1CostTax = Number((s1.billed_equiv_tokens - c1.billed_equiv_tokens).toFixed(1));
  const p2CostSaving = Number((c2.billed_equiv_tokens - s2.billed_equiv_tokens).toFixed(1));

  report.tiers[tierName] = {
    control: {
      dir: runs[c1Key].dir,
      workspace: countWorkspace(runs[c1Key].dir),
      phase1: c1,
      phase2: c2,
      combined: cTotal,
    },
    schemata: {
      dir: runs[s1Key].dir,
      workspace: countWorkspace(runs[s1Key].dir),
      phase1: s1,
      phase2: s2,
      combined: sTotal,
    },
    deltas: {
      phase1: {
        total_tokens_diff: p1RawTax,
        total_tokens_pct: pctDelta(s1.total_tokens, c1.total_tokens),
        billed_equiv_diff: p1CostTax,
        billed_equiv_pct: pctDelta(s1.billed_equiv_tokens, c1.billed_equiv_tokens),
        output_tokens_pct: pctDelta(s1.output_tokens, c1.output_tokens),
        input_tokens_pct: pctDelta(s1.input_tokens, c1.input_tokens),
      },
      phase2: {
        total_tokens_diff: s2.total_tokens - c2.total_tokens,
        total_tokens_pct: pctDelta(s2.total_tokens, c2.total_tokens),
        billed_equiv_diff: Number((s2.billed_equiv_tokens - c2.billed_equiv_tokens).toFixed(1)),
        billed_equiv_pct: pctDelta(s2.billed_equiv_tokens, c2.billed_equiv_tokens),
        pre_edit_total_diff: s2.pre_edit_tokens.total_tokens - c2.pre_edit_tokens.total_tokens,
        pre_edit_total_pct: pctDelta(s2.pre_edit_tokens.total_tokens, c2.pre_edit_tokens.total_tokens),
        pre_edit_billed_diff: Number(
          (s2.pre_edit_tokens.billed_equiv_tokens - c2.pre_edit_tokens.billed_equiv_tokens).toFixed(1)
        ),
        pre_edit_billed_pct: pctDelta(
          s2.pre_edit_tokens.billed_equiv_tokens,
          c2.pre_edit_tokens.billed_equiv_tokens
        ),
        files_read_pre_edit_diff: s2.files_read_count.pre_edit - c2.files_read_count.pre_edit,
        files_read_total_diff: s2.files_read_count.total - c2.files_read_count.total,
      },
      combined: {
        total_tokens_diff: sTotal.total_tokens - cTotal.total_tokens,
        total_tokens_pct: pctDelta(sTotal.total_tokens, cTotal.total_tokens),
        billed_equiv_diff: Number((sTotal.billed_equiv_tokens - cTotal.billed_equiv_tokens).toFixed(1)),
        billed_equiv_pct: pctDelta(sTotal.billed_equiv_tokens, cTotal.billed_equiv_tokens),
        output_tokens_pct: pctDelta(sTotal.output_tokens, cTotal.output_tokens),
        input_tokens_pct: pctDelta(sTotal.input_tokens, cTotal.input_tokens),
        turns_diff: sTotal.turns - cTotal.turns,
        tool_calls_diff: sTotal.tool_calls - cTotal.tool_calls,
      },
      amortization: {
        raw_tokens: computeAmortization(p1RawTax, p2RawSaving),
        billed_equiv: computeAmortization(p1CostTax, p2CostSaving),
      },
    },
  };

  const pfKey = `${tierName}-schemata-p1-fixed`;
  if (postFixRuns[pfKey]) {
    const sf1 = parseTranscript(postFixRuns[pfKey].conversationId);
    const sfCombined = sumPhases(sf1, s2);
    const pfRawTax = sf1.total_tokens - c1.total_tokens;
    const pfCostTax = Number((sf1.billed_equiv_tokens - c1.billed_equiv_tokens).toFixed(1));
    report.postFix[tierName] = {
      dir: postFixRuns[pfKey].dir,
      workspace: countWorkspace(postFixRuns[pfKey].dir),
      phase1: sf1,
      combinedWithCleanP2: sfCombined,
      vsPreFixP1: {
        total_tokens_diff: sf1.total_tokens - s1.total_tokens,
        total_tokens_pct: pctDelta(sf1.total_tokens, s1.total_tokens),
        billed_equiv_diff: Number((sf1.billed_equiv_tokens - s1.billed_equiv_tokens).toFixed(1)),
        billed_equiv_pct: pctDelta(sf1.billed_equiv_tokens, s1.billed_equiv_tokens),
        turns_diff: sf1.turns - s1.turns,
        failed_commands_diff: sf1.failed_commands - s1.failed_commands,
      },
      vsControlP1: {
        total_tokens_diff: pfRawTax,
        total_tokens_pct: pctDelta(sf1.total_tokens, c1.total_tokens),
        billed_equiv_diff: pfCostTax,
        billed_equiv_pct: pctDelta(sf1.billed_equiv_tokens, c1.billed_equiv_tokens),
        output_tokens_pct: pctDelta(sf1.output_tokens, c1.output_tokens),
      },
      vsControlCombined: {
        total_tokens_diff: sfCombined.total_tokens - cTotal.total_tokens,
        total_tokens_pct: pctDelta(sfCombined.total_tokens, cTotal.total_tokens),
        billed_equiv_diff: Number((sfCombined.billed_equiv_tokens - cTotal.billed_equiv_tokens).toFixed(1)),
        billed_equiv_pct: pctDelta(sfCombined.billed_equiv_tokens, cTotal.billed_equiv_tokens),
        output_tokens_pct: pctDelta(sfCombined.output_tokens, cTotal.output_tokens),
        turns_diff: sfCombined.turns - cTotal.turns,
        duration_diff: Number((sfCombined.duration_sec - cTotal.duration_sec).toFixed(1)),
      },
      amortization: {
        raw_tokens: computeAmortization(pfRawTax, p2RawSaving),
        billed_equiv: computeAmortization(pfCostTax, p2CostSaving),
      },
    };
  }
}

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify(report, null, 2));
