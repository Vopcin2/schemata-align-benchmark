#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HARNESS = 'F:/schemata-align-benchmark/benchmark/harness';
const OUT_PATH = 'F:/schemata-align-benchmark/benchmark/results/grades.json';

const tiers = ['small', 'medium', 'large'];
const combined = { generatedAt: new Date().toISOString(), tiers: {} };

for (const tier of tiers) {
  const script = path.join(HARNESS, `grade_${tier}.mjs`);
  const out = execFileSync(process.execPath, [script], {
    encoding: 'utf8',
    timeout: 90000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  combined.tiers[tier] = JSON.parse(out);
}

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(combined, null, 2), 'utf8');
console.log(JSON.stringify(combined, null, 2));
