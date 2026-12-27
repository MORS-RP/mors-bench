import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { match, parseJson, REGISTRY } from '../src/index.mjs';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const CASES = 'tests/capabilities/0.1/';
const cases = readdirSync(new URL(CASES, root))
  .filter((name) => /^M\d\d\.json$/.test(name))
  .sort()
  .map((name) => JSON.parse(read(CASES + name)));
const spec = read('spec/capabilities/0.1/spec.md');
const manifestSchema = JSON.parse(read('schemas/capabilities/0.1/manifest.schema.json'));
const requiresSchema = JSON.parse(read('schemas/capabilities/0.1/requires.schema.json'));

const RESULT_MEMBERS = ['decision', 'path', 'any_of', 'blockers', 'status'];

for (const c of cases) {
  test(`conformance ${c.id}: ${c.description}`, () => {
    const result = match(c.manifest, c.case);
    const got = Object.fromEntries(RESULT_MEMBERS.filter((key) => key in result).map((key) => [key, result[key]]));
    assert.deepEqual(got, c.expected, JSON.stringify(result.error ?? {}));
  });
}

test('§8 table and case files agree', () => {
  const rows = [...spec.matchAll(/^\| (M\d\d) \| (.*?) \| (.*?) \|$/gm)];
  assert.deepEqual(rows.map((row) => row[1]), cases.map((c) => c.id));
  for (const [, id, change, expected] of rows) {
    const c = cases.find((x) => x.id === id);
    assert.equal(c.description, change, id);
    assert.equal(c.expected.decision, expected.split(',')[0].trim(), id);
    const path = expected.match(/path (\d+)/);
    assert.equal(c.expected.path, path ? Number(path[1]) : undefined, id);
  }
});

test('registry: spec §5 tables, manifest schema and module agree', () => {
  const section = spec.slice(spec.indexOf('## 5. Initial capability registry'), spec.indexOf('## 6. Matching a case'));
  const fromSpec = section.split('\n')
    .filter((line) => line.startsWith('| `'))
    .flatMap((line) => [...line.split('|')[1].matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1]));
  assert.equal(new Set(fromSpec).size, fromSpec.length);
  assert.deepEqual([...fromSpec].sort(), [...REGISTRY]);
  const fromSchema = manifestSchema.definitions.CapabilityId.anyOf[0].enum;
  assert.deepEqual([...fromSchema].sort(), [...REGISTRY]);
});

test('schemas accept the structurally valid rows and reject the structural failures', () => {
  const ajv = new Ajv({ allErrors: true, strictTypes: false });
  const isManifest = ajv.compile(manifestSchema);
  const isFragment = ajv.compile(requiresSchema);
  // Rows the schemas must reject. M09 (dangling evidence ID) is a cross-reference only the matcher checks.
  const rejected = { M10: 'manifest', M16: 'requires', M17: 'manifest', M18: 'requires', M21: 'manifest' };
  for (const c of cases) {
    assert.equal(isManifest(c.manifest), rejected[c.id] !== 'manifest', `${c.id} manifest`);
    assert.equal(isFragment(c.case), rejected[c.id] !== 'requires', `${c.id} requires`);
  }
});

test('JSON text: duplicate member names are invalid at every depth', () => {
  const harbour = cases.find((c) => c.id === 'M01');
  const text = JSON.stringify(harbour.manifest);
  assert.deepEqual(parseJson(text), harbour.manifest);
  assert.equal(match(text, JSON.stringify(harbour.case)).decision, 'eligible');
  const nested = text.replace('"build":"2.4.1"', '"build":"2.4.1","\\u0062uild":"2.4.2"');
  const result = match(nested, harbour.case);
  assert.equal(result.decision, 'invalid');
  assert.match(result.error.reason, /duplicate member "build"/);
  assert.equal(match('{"format":1,"format":2}', harbour.case).decision, 'invalid');
  assert.equal(match(`${text} x`, harbour.case).decision, 'invalid');
});

test('a private ID is unknown unless the runner knows its definition', () => {
  const c = cases.find((x) => x.id === 'M14');
  const manifest = structuredClone(c.manifest);
  manifest.capabilities['x.lab.clock'] = { status: 'available', via: 'external' };
  assert.equal(match(manifest, c.case).decision, 'unresolved');
  assert.equal(match(manifest, c.case, { privateIds: ['x.lab.clock'] }).decision, 'eligible');
});
