import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSuite } from '@mors-rp/bench-runner';
import { bench, header } from '../../endpoint/test/helpers.mjs';
import { analyze, markdown } from '../dist/metrics.js';

const example = fileURLToPath(new URL('../../runner/examples/lighthouse/', import.meta.url));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const expected = () => json(new URL('../examples/keeper.json', import.meta.url));
const script = [
  header,
  {
    match: {},
    repeat: true,
    reply: { text: 'I ring once. [BELL 1]', usage: { prompt_tokens: 128, completion_tokens: 10 } },
  },
];
function setup(base, dir) {
  const baseDir = join(dir, 'assets');
  cpSync(example, baseDir, { recursive: true });
  const suite = json(join(baseDir, 'suite.json'));
  suite.models[0].base_url = base;
  return { suite, baseDir, out: join(dir, 'results.jsonl') };
}
const read = (path) =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
const save = (path, rows) => writeFileSync(path, rows.map((r) => JSON.stringify(r) + '\n').join(''));

test('real engine decisions, reply transformations and check failures stay isolated by profile and seed', async () => {
  await bench({ script }, async ({ base, dir, captures }) => {
    const { suite, ...opts } = setup(base, dir);
    suite.seeds.push(19);
    suite.models.push({ ...suite.models[0], id: 'second' });
    suite.scenarios[0].mors.trace = 'full';
    await runSuite(suite, opts);
    rmSync(opts.baseDir, { recursive: true });
    const checks = expected();
    checks.checks[0].excludes = ['BELL', 'a private answer'];
    checks.checks[1].contains = ['i   RING once.'];
    checks.checks[1].cross_turn_repetition = 3;
    checks.checks[0].memory_recall = ['private answer'];
    const report = await analyze(opts.out, checks);
    const { totals: t, attempts: a } = report;
    assert.equal(captures().length, 8);
    assert.deepEqual(t.lore.by_ref, [
      {
        scenario_id: 'missed-ferry',
        ref: 'harbor/island',
        observed: 8,
        activated: 4,
        delivered: 4,
        fired_empty: 0,
        stopped: { no_key_match: 4 },
      },
    ]);
    assert.equal(t.lore.delivery_units.total, 68);
    assert.equal(t.context.engine.by_source.lore, 68);
    assert.equal(
      Object.values(t.context.engine.by_source).reduce((a, b) => a + b),
      t.context.engine.used.total,
    );
    assert.equal(t.context.prompt_tokens.total, 1024);
    assert.equal(t.context.completion_tokens.total, 80);
    assert.equal(a[0].context.headroom, 3712);
    assert.equal(t.state.carry.equal, 4);
    assert.equal(t.state.carry.changed, 0);
    assert.equal(t.checks.state_after.failed, 4);
    assert.equal(t.checks.state_after.pass_rate, 0.5);
    assert.equal(t.checks.contains.passed, 4);
    assert.equal(t.checks.cross_turn_repetition.failed, 4);
    assert.equal(t.checks.memory_recall.failed, 4);
    assert.equal(t.checks.excludes.passed, 8);
    assert.equal(report.models[1].scenarios[0].totals.checks.state_after.planned, 4);
    assert.equal(t.behaviour.repeated_replies, 4);
    assert.deepEqual(
      a.map((r) => r.behaviour.repeated_reply),
      [false, true, false, true, false, true, false, true],
    );
    assert.match(markdown(report), /3 \| bench \| missed-ferry \| 17 \| 2 .*failed state_after chat.bells/);
    assert.doesNotMatch(
      JSON.stringify(report) + markdown(report),
      /i ring once|eastern lighthouse|rose island|private answer|BELL 1|127\.0\.0\.1/i,
    );
    assert.deepEqual(await analyze(opts.out, checks), report);
  });
});

test('retry does not double count a failed turn, bridge across it or penalize a user capture', async () => {
  await bench(
    {
      script: [
        header,
        { match: { call: 1 }, reply: script[1].reply },
        { match: { call: 3 }, reply: script[1].reply },
      ],
    },
    async ({ base, dir }) => {
      const { suite, ...opts } = setup(base, dir);
      const preset = join(opts.baseDir, 'keeper.mors.json');
      const data = json(preset);
      data.captures.push({ ...data.captures[0], source: 'user', id: 'byuser' });
      writeFileSync(preset, JSON.stringify(data));
      suite.scenarios[0].turns[1] += ' [BELL 2]';
      await runSuite(suite, opts);
      const first = await analyze(opts.out, expected());
      assert.equal(first.summary.failed, 1);
      assert.equal(first.totals.checks.state_after.unobserved, 1);
      assert.equal(first.totals.checks.absent.unobserved, 1);
      assert.equal(first.totals.state.commits, 1);
      assert.equal(first.totals.lore.turns, 1);
      const legacy = read(opts.out);
      legacy[0].runner_version = '0.2.1';
      save(opts.out, legacy);
      await runSuite(suite, { ...opts, resume: true });
      const { attempts, totals, summary } = await analyze(opts.out, expected());
      assert.equal(summary.completed, 1);
      assert.equal(totals.failed_attempts, 1);
      assert.equal(totals.checks.state_after.unobserved, 0);
      assert.equal(totals.duration_ms.n, 2);
      assert.deepEqual(totals.state.carry, {
        boundaries: 1,
        equal: 0,
        changed: 0,
        unknown: 0,
        user_updated: 1,
      });
      assert.equal(attempts[2].line, 4);
      assert.equal(attempts[2].turn, 2);
      assert.equal(totals.lore.turns, 2);
    },
  );
});

test('redacted variables and missing lore decisions are unknown, visible discontinuities are reported', async () => {
  await bench({ script }, async ({ base, dir }) => {
    const { suite, ...opts } = setup(base, dir);
    await runSuite(suite, opts);
    const rows = read(opts.out);
    const prev = rows[1].mors.trace.turns[0].commit.state_after;
    const next = rows[2].mors.trace.turns[0].assembly.snapshot;
    for (const v of [prev, next]) {
      v.chat.hidden = [{ $redacted: { length: 6 } }];
      v.namespaces = { harbor: { open: true } };
    }
    next.chat.bells = 0;
    save(opts.out, rows);
    const checks = expected();
    checks.checks[0].state_after = {
      'chat.hidden': ['secret'],
      'chat.missing': true,
      'state.harbor.open': true,
    };
    checks.checks[1].absent.push('harbor/typo');
    const { totals, attempts } = await analyze(opts.out, checks);
    assert.deepEqual(attempts[1].state.carry.changed, ['chat.bells']);
    assert.equal(totals.state.carry.equal, 1);
    assert.equal(totals.state.carry.unknown, 1);
    assert.equal(totals.checks.state_after.unknown, 1);
    assert.equal(totals.checks.state_after.passed, 1);
    assert.equal(totals.checks.state_after.failed, 2);
    assert.equal(totals.checks.absent.unknown, 1);
    assert.equal(totals.checks.absent.passed, 1);
  });
});

test('lore budget rejection, trimming, prompt reserve and engine overflow are independent', async () => {
  await bench({ script }, async ({ base, dir }) => {
    const { suite, ...opts } = setup(base, dir);
    const book = join(opts.baseDir, 'harbor.mors.json');
    const data = json(book);
    data.scan.budget = { tokens: 1 };
    writeFileSync(book, JSON.stringify(data));
    suite.models[0].context_tokens = 310;
    await runSuite(suite, opts);
    const { totals: t, attempts } = await analyze(opts.out, expected());
    assert.equal(t.lore.stopped.budget_cut, 1);
    assert.equal(t.checks.delivered.failed, 1);
    assert.equal(t.lore.activated, 0);
    assert.equal(t.context.engine.overflows, 2);
    assert.ok(t.context.engine.examples_removed > 0);
    assert.ok(t.context.engine.history_removed > 0);
    assert.equal(t.context.over_prompt_limit, 2);
    assert.equal(attempts[0].context.headroom, -74);
  });
});

test('an activated but empty entry is not delivered, and a preset without lore has no lore measurements', async () => {
  await bench({ script }, async ({ base, dir }) => {
    const { suite, ...opts } = setup(base, dir);
    const book = join(opts.baseDir, 'harbor.mors.json');
    const data = json(book);
    data.entries[0].content = '';
    writeFileSync(book, JSON.stringify(data));
    const extra = structuredClone(suite.scenarios[0]);
    extra.id = 'no-book';
    delete extra.mors.lorebooks;
    suite.scenarios.push(extra);
    await runSuite(suite, opts);
    const { totals: t, models } = await analyze(opts.out, expected());
    assert.equal(t.lore.activated, 1);
    assert.equal(t.lore.fired_empty, 1);
    assert.equal(t.lore.delivered, 0);
    assert.equal(t.checks.delivered.failed, 1);
    assert.equal(models[0].scenarios[1].totals.lore, null);
  });
});

function offline(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-metrics-'));
    try {
      const path = join(dir, 'plain.jsonl');
      const suite = json(new URL('../../runner/examples/endpoint.json', import.meta.url));
      const rows = [
        { format: 'mors.bench.run', version: '0.1', runner_version: '0.2.0', created_at: '', suite },
      ];
      for (const [i, user] of suite.scenarios[0].turns.entries()) {
        rows.push({
          format: 'mors.bench.turn',
          version: '0.1',
          model_id: 'script',
          scenario_id: 'unexpected-visitor',
          seed: 17,
          turn: i + 1,
          user,
          started_at: '',
          duration_ms: 99 + i,
          result: {
            status: 'ok',
            assistant: 'Тихий голос из зала позвал меня. '.repeat(3),
            reported_model: null,
            finish_reason: i ? 'stop' : 'length',
            prompt_tokens: i ? 0 : null,
            completion_tokens: i ? 64 : null,
          },
        });
      }
      save(path, rows);
      await fn(path, rows, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  'legacy results preserve missing counts, actual zeros and independent length signals',
  offline(async (path) => {
    const { totals: t, attempts } = await analyze(path);
    assert.equal(t.lore, null);
    assert.equal(t.state, null);
    assert.equal(t.context.engine, null);
    assert.equal(t.context.prompt_tokens.n, 1);
    assert.equal(t.context.prompt_tokens.total, 0);
    assert.equal(t.context.prompt_fraction.mean, null);
    assert.equal(t.behaviour.repeated_phrases, 2);
    assert.equal(t.behaviour.repeated_replies, 1);
    assert.equal(t.behaviour.finish.length, 1);
    assert.equal(attempts[0].behaviour.at_token_cap, null);
    assert.equal(attempts[1].behaviour.at_token_cap, true);
    assert.equal(attempts[1].behaviour.finish, 'stop');
  }),
);

test(
  'empty plans and invalid expectations or journals never manufacture passes',
  offline(async (path, rows) => {
    save(path, rows.slice(0, 1));
    const check = { scenario_id: 'unexpected-visitor', turn: 1, contains: ['text'] };
    const file = { ...expected(), suite_id: 'tavern', checks: [check] };
    const report = await analyze(path, file);
    assert.equal(report.totals.checks.contains.unobserved, 1);
    assert.equal(report.summary.pending, 1);
    assert.equal(report.totals.duration_ms.total, null);
    await assert.rejects(analyze(path, expected()), /another suite/);
    for (const checks of [
      [check, check],
      [{ ...check, turn: 5 }],
      [{ ...check, absent: ['a/b'] }],
      [{ ...check, excludes: ['Text'] }],
      [{ ...check, typo: true }],
    ]) {
      await assert.rejects(analyze(path, { ...file, checks }));
    }
    save(path, [rows[0], rows[2]]);
    await assert.rejects(analyze(path), /Inconsistent/);
    writeFileSync(path, '{');
    await assert.rejects(analyze(path), /Broken JSON/);
  }),
);

test(
  'CLI output is private and exclusive, and malformed traces fail with a source line',
  offline(async (path, rows, dir) => {
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const run = (...args) => spawnSync(process.execPath, [cli, path, ...args], { encoding: 'utf8' });
    const out = join(dir, 'new', 'test.metrics.json');
    assert.match(run().stdout, /MORS Bench/);
    assert.equal(run('--out', out).status, 0);
    assert.equal(json(out).format, 'mors.bench.metrics');
    assert.equal(statSync(out).mode & 0o777, 0o600);
    assert.notEqual(run('--out', out).status, 0);
    const c = rows[0].suite.scenarios[0];
    c.mors = { preset: 'x' };
    rows[0].assets = [{ scenario_id: c.id, digest: '0'.repeat(64) }];
    rows[1].mors = {
      trace: {
        format: 'mors.trace',
        version: '0.3',
        producer: {},
        run: { seed: '17' },
        turns: [{ assembly: {}, commit: {} }],
      },
      user: { content: 'ok' },
      assistant: { content: 'ok', commit: null, activated: [] },
    };
    save(path, rows.slice(0, 2));
    await assert.rejects(analyze(path), /Trace at result line 2/);
  }),
);
