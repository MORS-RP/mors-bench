// Local verification only. No registry calls, credentials, tags or publication.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const target = 'artifacts/creator-lab';
const packages = ['runner', 'metrics', 'report', 'judge', 'contest'];
const graph = { runner: [], metrics: ['runner'], report: ['metrics'], judge: ['metrics', 'report'], contest: packages.slice(0, 4) };
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const run = (bin, args) => execFileSync(bin, args, { maxBuffer: 8 * 1024 * 1024 });
const registry = 'https://registry.npmjs.org/';
const repository = 'git+https://github.com/MORS-RP/mors-bench.git';
// Judge 0.9.0 is already published. Its immutable dependency pins can coexist
// with the new Metrics and Report used directly by Contest.
const judge090 = new Map([
  ['@mors-rp/bench-metrics', '0.3.2'],
  ['@mors-rp/bench-report', '0.5.0'],
]);
const versions = new Map();
const records = [];
const tag = process.argv[2];
assert.equal(read('package.json').private, true, 'Keep the workspace private');
assert(process.argv.length <= 3 && tag !== '', 'Expected at most one nonempty candidate tag');

for (const part of packages) {
  const dir = 'packages/' + part;
  const manifest = read(dir + '/package.json');
  const { name, version, dependencies, bin, exports: api } = manifest;
  assert.equal(name, '@mors-rp/bench-' + part);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert(!manifest.private);
  assert.equal(manifest.license, 'Apache-2.0');
  assert.equal(manifest.repository.url, repository);
  assert.equal(manifest.repository.directory, dir);
  assert.deepEqual(manifest.publishConfig, { access: 'public', registry });
  const internal = Object.keys(dependencies).filter((n) => n.startsWith('@mors-rp/bench-'));
  assert.deepEqual(internal.sort(), graph[part].map((n) => '@mors-rp/bench-' + n).sort());
  const pins = part === 'judge' && version === '0.9.0' ? judge090 : versions;
  for (const dep of internal) assert.equal(dependencies[dep], pins.get(dep), 'Mismatched ' + dep);
  for (const dep of Object.values(dependencies)) assert.match(dep, /^[~^]?\d+\.\d+\.\d+$/);
  versions.set(name, version);

  const file = `mors-rp-bench-${part}-${version}.tgz`;
  const archive = join('artifacts', file);
  const names = run('tar', ['-tzf', archive]).toString().trimEnd().split('\n').sort();
  // Compare the actual archive against tracked inputs and the two compiler outputs per source.
  // Never rely on .gitignore to keep private samples, stale builds or keys out of a package.
  const tracked = run('git', ['ls-files', '-z', dir + '/']).toString().split('\0').filter(Boolean);
  const expected = new Set(['package.json', 'LICENSE', 'README.md']);
  for (const path of tracked) {
    const rel = path.slice(dir.length + 1);
    if (/^src\/.+\.ts$/.test(rel)) {
      const compiled = 'dist/' + rel.slice(4, -3);
      expected.add(compiled + '.js');
      expected.add(compiled + '.d.ts');
    } else if (/^(assets|schemas|examples|organizer)\//.test(rel) || rel === 'setup-key.mjs') {
      expected.add(rel);
    }
  }
  assert.deepEqual(names, [...expected].map((s) => 'package/' + s).sort(), 'Unexpected files in ' + file);
  for (const value of [...Object.values(bin), ...Object.values(api).flatMap((v) =>
    typeof v === 'string' ? [] : [v.types, v.default])]) {
    assert(expected.has(value.replace(/^\.\//, '')), 'Missing entry point ' + value);
  }
  for (const rel of expected) {
    assert(!/(^|\/)(?:\.|runs\/|private\/)|\.(?:pem|key|env|log|ballot\.json|trace\.json)$/i.test(rel), rel);
    const bytes = run('tar', ['-xOzf', archive, 'package/' + rel]);
    assert(bytes.equals(readFileSync(join(dir, rel))), 'Stale package member ' + rel);
    if (!/\.(ttf|jpg|png)$/.test(rel))
      assert(!/-----BEGIN [\w ]*PRIVATE KEY-----|npm_[a-zA-Z0-9]{30,}|\/home\/[^/]+\/|\/Users\/[^/]+\//.test(bytes.toString()), 'Check sensitive data in ' + rel);
  }
  const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
  records.push({ name, version, tag: `bench-${part}-v${version}`, file, sha256 });
  console.log(`${name}@${version}: ${names.length} files verified`);
}

const selected = records.filter((row) => row.tag === tag);
if (tag) assert.equal(selected.length, 1, 'Unknown package or tag does not match version');
mkdirSync(target, { recursive: true });
for (const { file } of records) copyFileSync(join('artifacts', file), join(target, file));
writeFileSync(join(target, 'manifest.json'), JSON.stringify(records, null, 2) + '\n');
writeFileSync(join(target, 'SHA256SUMS'), records.map(({ sha256, file }) => sha256 + '  ' + file + '\n').join(''));
if (tag) {
  const { file, sha256 } = selected[0];
  const folder = join('artifacts', tag);
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(target, file), join(folder, file));
  writeFileSync(join(folder, 'SHA256SUMS'), sha256 + '  ' + file + '\n');
  console.log('Selected tested archive for ' + tag);
}
