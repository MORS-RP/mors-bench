import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const pkg = JSON.parse(readFileSync('packages/endpoint/package.json', 'utf8'));
const archive = resolve('artifacts', 'mors-rp-bench-endpoint-' + pkg.version + '.tgz');
const dir = mkdtempSync(join(tmpdir(), 'bench-package-'));
const opts = { cwd: dir, encoding: 'utf8' };
const bin = join(dir, 'node_modules/.bin/mors-bench-endpoint');
let child;
try {
  writeFileSync(join(dir, 'package.json'), '{"private":true}');
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline', archive],
    opts,
  );
  assert.match(execFileSync(bin, ['--help'], opts), /inspect/);
  const script = 'node_modules/@mors-rp/bench-endpoint/examples/tavern.jsonl';
  child = spawn(bin, ['serve', '--port', '0', '--script', script], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  const [, port] = line.match(/127\.0\.0\.1:(\d+)$/);
  const response = await fetch('http://127.0.0.1:' + port + '/v1/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer test-credential', 'content-type': 'application/json' },
    body: '{"prompt":"Hello from the archive"}',
  });
  assert.equal((await response.json()).choices[0].text, 'The barkeep looks up.');
  const summary = execFileSync(bin, ['inspect', 'captures.jsonl'], opts);
  assert.match(summary, /Hello from the archive/);
  assert.doesNotMatch(readFileSync(join(dir, 'captures.jsonl'), 'utf8'), /test-credential/);
  console.log(pkg.name + '@' + pkg.version + ' passed installation and CLI smoke tests.');
} finally {
  if (child && child.exitCode === null && child.kill()) await once(child, 'exit');
  rmSync(dir, { recursive: true, force: true });
}
