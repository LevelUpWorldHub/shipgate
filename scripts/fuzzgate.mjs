#!/usr/bin/env node
/**
 * Run FuzzGate property tests one module at a time with a 60s budget each.
 * Writes .fuzzgate/summary.json, a markdown comment body, and crash artifacts.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const TEST_DIR = join(ROOT, 'test', 'fuzzgate');
const OUT_DIR = join(ROOT, '.fuzzgate');
const CRASH_DIR = join(OUT_DIR, 'crashes');
const BUDGET_MS = 60_000;

function moduleName(file) {
  return file.replace(/\.property\.test\.ts$/, '');
}

function extractCrash(property, failureMessages) {
  const text = (failureMessages || []).join('\n');
  const counterexample =
    text.match(/Counterexample:\s*([\s\S]*?)(?:\nShrunk |\nGot error:|\nHint:|$)/)?.[1]?.trim() ??
    text.match(/\{ seed:[\s\S]*$/)?.[0]?.trim() ??
    null;
  return {
    property,
    minimalInput: counterexample,
    stackTrace: text,
  };
}

function runModule(file) {
  const name = moduleName(file);
  const jsonPath = join(OUT_DIR, `${name}.json`);
  const started = Date.now();
  const result = spawnSync(
    'npx',
    [
      'vitest',
      'run',
      '--config',
      'vitest.fuzzgate.config.ts',
      join('test', 'fuzzgate', file),
      '--reporter=json',
      `--outputFile=${jsonPath}`,
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: BUDGET_MS,
      env: { ...process.env, CI: 'true' },
    },
  );
  const elapsedMs = Date.now() - started;
  const timedOut = result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM';
  let report = null;
  if (existsSync(jsonPath)) {
    try {
      report = JSON.parse(readFileSync(jsonPath, 'utf8'));
    } catch {
      report = null;
    }
  }

  const properties = [];
  const crashes = [];
  if (report?.testResults) {
    for (const suite of report.testResults) {
      for (const assertion of suite.assertionResults || []) {
        const title = assertion.fullName || assertion.title;
        const status = assertion.status === 'passed' ? 'pass' : 'fail';
        properties.push({ name: title, status, durationMs: assertion.duration ?? null });
        if (status === 'fail') {
          const crash = extractCrash(title, assertion.failureMessages);
          crashes.push(crash);
          const safe = title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
          writeFileSync(join(CRASH_DIR, `${name}__${safe}.json`), JSON.stringify(crash, null, 2));
          writeFileSync(
            join(CRASH_DIR, `${name}__${safe}.txt`),
            `property: ${title}\nminimal input: ${crash.minimalInput ?? '(see stack)'}\n\n${crash.stackTrace}\n`,
          );
        }
      }
    }
  }

  const failed =
    timedOut ||
    result.status !== 0 ||
    properties.some((item) => item.status === 'fail') ||
    properties.length === 0;

  if (failed && crashes.length === 0) {
    const combined = `${result.stdout || ''}\n${result.stderr || ''}\n${result.error || ''}`.trim();
    const counterexample = combined.match(/Counterexample:\s*([\s\S]*?)(?:\nShrunk |\nGot |\nHint:|$)/)?.[1]?.trim() ?? null;
    const property =
      combined.match(/property\.test\.ts > ([^\n]+)/)?.[1]?.trim() ||
      (timedOut ? `${name} (60s budget)` : `${name} (module run)`);
    const crash = {
      property,
      minimalInput: counterexample,
      stackTrace: combined,
    };
    crashes.push(crash);
    writeFileSync(join(CRASH_DIR, `${name}__run.json`), JSON.stringify(crash, null, 2));
    writeFileSync(join(CRASH_DIR, `${name}__run.txt`), `${crash.property}\n\n${crash.stackTrace}\n`);
  }

  return {
    module: name,
    file: join('test', 'fuzzgate', file),
    elapsedMs,
    budgetMs: BUDGET_MS,
    timedOut,
    exitStatus: result.status,
    signal: result.signal,
    status: failed ? 'fail' : 'pass',
    properties,
    crashes,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function markdown(summary) {
  const lines = [
    '<!-- fuzzgate-summary -->',
    '## FuzzGate',
    '',
    `**Conclusion:** ${summary.conclusion}`,
    `**Head:** \`${summary.sha}\``,
    `**Budget:** 60 seconds per module`,
    '',
    '| Module | Result | Properties | Time |',
    '|---|---|---|---|',
  ];
  for (const mod of summary.modules) {
    const passed = mod.properties.filter((item) => item.status === 'pass').length;
    lines.push(
      `| \`${mod.module}\` | ${mod.status} | ${passed}/${mod.properties.length} | ${mod.elapsedMs}ms |`,
    );
  }
  lines.push('', '### Properties', '');
  for (const mod of summary.modules) {
    lines.push(`#### ${mod.module}`);
    for (const property of mod.properties) {
      lines.push(`- ${property.status === 'pass' ? 'pass' : 'FAIL'}: ${property.name}`);
    }
    if (mod.properties.length === 0) lines.push('- FAIL: no properties reported');
    lines.push('');
  }
  if (summary.crashes.length) {
    lines.push('### Crashes', '');
    for (const crash of summary.crashes) {
      lines.push(`- **${crash.property}**`);
      if (crash.minimalInput) lines.push(`  - minimal input: \`${String(crash.minimalInput).slice(0, 500)}\``);
    }
    lines.push('');
  }
  if (summary.skipped?.length) {
    lines.push('### Skipped', '');
    for (const item of summary.skipped) lines.push(`- ${item}`);
    lines.push('');
  }
  return lines.join('\n');
}

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(CRASH_DIR, { recursive: true });

const files = readdirSync(TEST_DIR)
  .filter((file) => file.endsWith('.property.test.ts'))
  .sort();

if (files.length === 0) {
  console.error('No FuzzGate property tests found in test/fuzzgate');
  process.exit(1);
}

const skipped = existsSync(join(TEST_DIR, 'SKIPPED.md'))
  ? readFileSync(join(TEST_DIR, 'SKIPPED.md'), 'utf8')
      .split('\n')
      .map((line) => line.replace(/^- /, '').trim())
      .filter(Boolean)
  : [];

const modules = files.map(runModule);
const crashes = modules.flatMap((mod) => mod.crashes);
const conclusion = modules.every((mod) => mod.status === 'pass') ? 'pass' : 'fail';
const summary = {
  conclusion,
  sha: process.env.GITHUB_SHA || spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
  modules,
  crashes,
  skipped,
};
writeFileSync(join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
writeFileSync(join(OUT_DIR, 'comment.md'), markdown(summary));

for (const mod of modules) {
  console.log(`\n=== ${mod.module} (${mod.status}, ${mod.elapsedMs}ms) ===`);
  if (mod.stdout) process.stdout.write(mod.stdout);
  if (mod.stderr) process.stderr.write(mod.stderr);
}

console.log(`\nFuzzGate ${conclusion}: ${modules.filter((m) => m.status === 'pass').length}/${modules.length} modules`);
process.exit(conclusion === 'pass' ? 0 : 1);
