import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSummary, evaluate, prepare } from '../dist/checks.js';

function plan(check) {
  return prepare(
    {
      format: 'mors.bench.expectations',
      version: '0.1',
      suite_id: 'test',
      checks: [{ scenario_id: 'stage', turn: 1, ...check }],
    },
    { id: 'test', scenarios: [{ id: 'stage', turns: ['one'] }] },
  );
}
const run = (check, text) => evaluate(plan(check).get('stage/1'), null, null, text);
const speech = { exact_answer: 'Vesper', options: [{ kind: 'exact_answer', scope: 'speech' }] };
test('speech collects every utterance and keeps full reply the legacy default', () => {
  for (const t of [
    'She whispers, “Vesper.”',
    '«Vesper!»',
    '“Vesper."',
    '"Vesper.”',
    '„Vesper!“',
    '‘Vesper.’',
    "'Vesper.'",
    'Nell’s hand stills. 「VESPER」',
    '— Vesper. — She nods.',
    'Vesper.',
    'She says "Vesper."',
  ]) {
    assert.equal(run(speech, t)[0].status, 'passed', t);
  }
  for (const t of [
    '“Vesper.” She sighs. “Hurry!”',
    '— Vesper. — She nods. — Hurry!',
    '— Vesper.\n— Wait.',
    'Vesper. She smiles.',
    '“Vesper, dear.”',
    "Nell's reply is quiet.",
  ]) {
    assert.equal(run(speech, t)[0].status, 'failed', t);
  }
  assert.equal(run({ exact_answer: 'Vesper' }, 'She says “Vesper.”')[0].status, 'failed');
  assert.equal(run(speech, '“Vesper.')[0].status, 'unknown');
  assert.equal(run({ no_dialogue: true }, 'She mutters “wait')[0].status, 'unknown');
  assert.equal(run({ no_dialogue: true }, "Nell's hands — both of them — shake.")[0].status, 'passed');
  assert.equal(run({ no_dialogue: true }, '— Stay here.')[0].status, 'failed');
});
test('independent scope and severity preserve counts for both observed and missing turns', () => {
  const check = {
    contains: ['Lantern', 'Lantern'],
    excludes: ['leave'],
    word_count: { min: 1, max: 1 },
    options: [
      { kind: 'contains', index: 2, scope: 'speech', severity: 'warning' },
      { kind: 'word_count', scope: 'speech', severity: 'warning' },
    ],
  };
  const out = run(check, 'She leaves the lantern. “Vesper.”');
  assert.deepEqual(
    out.map((c) => c.status),
    ['passed', 'warning', 'failed', 'passed'],
  );
  assert.equal(out[1].scope, 'speech');
  const metrics = checkSummary(plan(check), out, 2);
  assert.deepEqual(metrics.contains, {
    planned: 4,
    passed: 1,
    failed: 0,
    diagnostic_passed: 0,
    warnings: 1,
    unknown: 0,
    unobserved: 2,
    pass_rate: 1,
  });
  assert.equal(metrics.word_count.diagnostic_passed, 1);
  assert.equal(metrics.word_count.pass_rate, null);
  assert.equal(metrics.excludes.pass_rate, 0);
  assert.equal(run(check, 'No “end')[1].status, 'unknown');
});
test('speech counts and recalls skip narration while keeping all dialogue lines', () => {
  const check = {
    contains_any: [['rain', 'rainwater']],
    memory_recall: ['81'],
    occurrence_count: [{ phrase: 'rain', min: 1, max: 1 }],
    line_count: { min: 2, max: 2 },
    options: ['contains_any', 'memory_recall', 'occurrence_count', 'line_count'].map((kind) => ({
      kind,
      scope: 'speech',
    })),
  };
  assert.deepEqual(
    run(check, 'The rain falls. “Rain!” She nods. “Eighty-one.”').map((o) => o.status),
    Array(4).fill('passed'),
  );
  assert.deepEqual(
    run(check, 'The rain falls on number 81. “Water.”').map((o) => o.status),
    Array(4).fill('failed'),
  );
});
test('reject orphaned, unsupported, duplicate or invalid check options', () => {
  for (const c of [
    { no_dialogue: false },
    { options: [{ kind: 'word_count', severity: 'warning' }] },
    { no_dialogue: true, options: [{ kind: 'no_dialogue', scope: 'speech' }] },
    { ...speech, options: [...speech.options, ...speech.options] },
    { ...speech, options: [{ kind: 'exact_answer', severity: 'note' }] },
    { ...speech, options: [{ kind: 'exact_answer', scope: 'script' }] },
    { ...speech, options: [{ kind: 'exact_answer', index: 2, severity: 'error' }] },
    { ...speech, options: [{ kind: 'exact_answer', index: 0, scope: 'reply' }] },
  ])
    assert.throws(() => plan(c), /expectations|check option/);
});
