import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RESULTS_DIR = path.resolve(__dirname, '..', 'results');

function readResultJson(filename) {
  const fullPath = path.join(RESULTS_DIR, filename);
  assert.equal(fs.existsSync(fullPath), true, `Missing result file: ${fullPath}`);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

describe('Schemata Align benchmark result integrity', () => {
  it('parses run_manifest.json, metrics.json, and grades.json cleanly', () => {
    const manifest = readResultJson('run_manifest.json');
    const metrics = readResultJson('metrics.json');
    const grades = readResultJson('grades.json');

    assert.ok(manifest.runs && typeof manifest.runs === 'object');
    assert.ok(manifest.postFixRuns && typeof manifest.postFixRuns === 'object');
    assert.ok(metrics.tiers && typeof metrics.tiers === 'object');
    assert.ok(metrics.postFix && typeof metrics.postFix === 'object');
    assert.ok(grades.tiers && typeof grades.tiers === 'object');
  });

  it('contains small, medium, and large tiers with control, schemata, deltas, and postFix', () => {
    const metrics = readResultJson('metrics.json');
    for (const tier of ['small', 'medium', 'large']) {
      const entry = metrics.tiers[tier];
      assert.ok(entry, `Missing metrics.tiers.${tier}`);
      assert.ok(entry.control, `Missing control for ${tier}`);
      assert.ok(entry.schemata, `Missing schemata for ${tier}`);
      assert.ok(entry.deltas, `Missing deltas for ${tier}`);
      assert.ok(metrics.postFix[tier], `Missing metrics.postFix.${tier}`);
    }
  });

  it('matches billed_equiv_tokens = 1.0*input + 0.1*cache + 4.0*output across all runs', () => {
    const metrics = readResultJson('metrics.json');
    const checkRun = (label, run) => {
      const expected =
        run.input_tokens * 1.0 +
        run.cache_read_tokens * 0.1 +
        run.output_tokens * 4.0;
      const diff = Math.abs(run.billed_equiv_tokens - expected);
      assert.ok(
        diff <= 0.2,
        `${label}: billed_equiv_tokens=${run.billed_equiv_tokens} != expected=${expected}`
      );
    };

    for (const tier of ['small', 'medium', 'large']) {
      const t = metrics.tiers[tier];
      for (const arm of ['control', 'schemata']) {
        for (const phase of ['phase1', 'phase2']) {
          checkRun(`${tier}.${arm}.${phase}`, t[arm][phase]);
        }
      }
      checkRun(`postFix.${tier}.phase1`, metrics.postFix[tier].phase1);
    }
  });

  it('records zero failed commands in all three postFix Phase 1 validation runs', () => {
    const metrics = readResultJson('metrics.json');
    for (const tier of ['small', 'medium', 'large']) {
      const p1 = metrics.postFix[tier].phase1;
      assert.equal(p1.failed_commands, 0, `postFix.${tier}.phase1 had failed_commands=${p1.failed_commands}`);
    }
  });

  it('shows 100% black-box checks passed across all arms in grades.json', () => {
    const grades = readResultJson('grades.json');
    for (const tier of ['small', 'medium', 'large']) {
      const tierGrades = grades.tiers[tier];
      assert.ok(tierGrades && Array.isArray(tierGrades.results) && tierGrades.results.length > 0);
      for (const armResult of tierGrades.results) {
        assert.equal(
          armResult.passed,
          armResult.total,
          `${armResult.arm}: passed ${armResult.passed}/${armResult.total}`
        );
        for (const chk of armResult.checks) {
          assert.equal(chk.ok, true, `${armResult.arm} check failed: ${chk.name}`);
        }
      }
    }
  });
});
