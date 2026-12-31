import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSummary, evaluate, prepare } from '../dist/checks.js';

const suite = { id: 'demo', scenarios: [{ id: 'scene', turns: ['one', 'two', 'three'] }] };
function index(check, turn = 2) {
  return prepare(
    {
      format: 'mors.bench.expectations',
      version: '0.1',
      suite_id: 'demo',
      checks: [{ scenario_id: 'scene', turn, ...check }],
    },
    suite,
  );
}
function run(check, text, history = []) {
  const plan = index(check);
  const rows = evaluate(plan.get('scene/2'), null, null, text, new Set(history));
  const summary = checkSummary(plan, rows, 1);
  assert.equal(
    Object.values(summary).reduce((n, item) => n + item.planned, 0),
    rows.length,
  );
  assert.ok(Object.values(summary).every((item) => item.unobserved === 0));
  return rows.map((r) => r.status === 'passed');
}

test('exact answers, independent alternatives and legacy substrings have distinct semantics', () => {
  const exact = { exact_answer: 'Vésper' };
  assert.deepEqual(run(exact, ' “VE\u0301SPER!” '), [true]);
  assert.deepEqual(run(exact, 'Vésper, she said.'), [false]);
  const check = {
    contains: ['rain'],
    contains_any: [
      ['rain', 'rain water'],
      ['song', 'песня'],
    ],
  };
  assert.deepEqual(run(check, 'train · песня!'), [true, false, true]);
  assert.deepEqual(run(check, 'Rain-water'), [true, true, false]);
});

test('ranges are inclusive, count nonoverlapping words, and preserve nonblank lines', () => {
  const check = {
    occurrence_count: [
      { phrase: 'Finch', min: 1, max: 1 },
      { phrase: 'A A', max: 1 },
      { phrase: 'bird', max: 0 },
    ],
    word_count: { min: 5, max: 5 },
    line_count: { min: 2, max: 2 },
  };
  assert.deepEqual(run(check, 'Finch, bullfinch\r\n \t\nA A A\u2028'), [true, true, true, true, true]);
  assert.deepEqual(run(check, 'Finch Finch bird A A A A'), [false, false, false, false, false]);
  assert.deepEqual(run({ line_count: { max: 0 }, word_count: { max: 0 } }, '   \n\t'), [true, true]);
});

test('recall distinguishes whole facts, spoken numbers, identifiers and leading zeroes', () => {
  const check = { memory_recall: ['C14', '81', '07', 'blue'] };
  for (const text of [
    'C14 81 07 BLUE',
    'C-fourteen, eighty-one, zero seven, blue!',
    'C 1 4, eight one, 0 7, blue',
  ])
    assert.deepEqual(run(check, text), [true, true, true, true]);
  assert.deepEqual(run(check, 'C140 181 seven bluebell'), [false, false, false, false]);
});

test('repetition compares contiguous words without splicing across earlier replies', () => {
  const check = { cross_turn_repetition: 3 };
  assert.deepEqual(run(check, 'We wait here!', ['we wait', 'here today']), [true]);
  assert.deepEqual(run(check, 'We wait here!', ['so we WAIT, here today', 'other reply']), [false]);
  assert.deepEqual(run(check, 'We wait', ['we wait here']), [true]);
  assert.throws(() => index(check, 1), /earlier reply/);
});

test('reject missing, reversed, duplicated or invalid limits and phrases', () => {
  for (const invalid of [
    { word_count: {} },
    { line_count: { min: -1 } },
    { line_count: { min: 2, max: 1 } },
    { occurrence_count: [{ phrase: 'abc' }] },
    { occurrence_count: [{ phrase: 'x', min: 1.5 }] },
    { exact_answer: '…' },
    { contains_any: [[]] },
    { contains_any: [['A', 'a!']] },
    {
      contains_any: [
        ['x', 'y'],
        ['Y', 'X'],
      ],
    },
    { memory_recall: ['!'] },
    { cross_turn_repetition: 1 },
    { cross_turn_repetition: 65 },
  ])
    assert.throws(() => index(invalid), /expectations|phrases|answer|Minimum|Duplicate/);
});
