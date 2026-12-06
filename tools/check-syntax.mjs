#!/usr/bin/env node
/**
 * Syntax-check every JS file in the project with the right module type:
 * popup/** are ES modules; content/**, background/** are classic scripts.
 * Usage: node tools/check-syntax.mjs
 */
import { readdirSync, statSync, readFileSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'vendor' || entry === 'node_modules' || entry === '.git') continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (extname(p) === '.js' || extname(p) === '.mjs') yield p;
  }
}

const ESM_DIRS = ['popup', 'offscreen', 'tools', 'build/popup', 'build/offscreen'];
const tmp = join(os.tmpdir(), `syntax-check-${process.pid}.mjs`);
let failures = 0;
let checked = 0;

for (const file of walk(root)) {
  const rel = file.slice(root.length + 1);
  const isEsm = ESM_DIRS.some((d) => rel.startsWith(d)) || extname(file) === '.mjs';
  checked++;
  try {
    if (isEsm) {
      writeFileSync(tmp, readFileSync(file, 'utf8'));
      execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
    } else {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }
    console.log(`  ok   ${rel}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${rel}\n${err.stderr || err.message}`);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

console.log(`\n${checked} files checked, ${failures} failure(s).`);
process.exit(failures ? 1 : 0);
