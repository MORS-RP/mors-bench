import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '@mors-rp/bench-metrics';
import { bench, header } from '../../endpoint/test/helpers.mjs';
import { runSuite } from '@mors-rp/bench-runner';
import { readReplies, renderBatch, renderReport } from '../dist/report.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const lighthouse = fileURLToPath(new URL('../../runner/examples/lighthouse/', import.meta.url));
const checks = json(new URL('../../metrics/examples/keeper.json', import.meta.url));
const script = [
  header,
  {
    match: {},
    repeat: true,
    reply: { text: 'Confidential answer. [BELL 1]', usage: { prompt_tokens: 110, completion_tokens: 10 } },
  },
];
const file = (dir, name) => join(dir, name);
const save = (path, data) => writeFileSync(path, JSON.stringify(data));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

async function journal(dir, base) {
  const suite = json(join(lighthouse, 'suite.json'));
  suite.models[0].base_url = base;
  suite.models.push({ ...suite.models[0], id: 'second' });
  suite.scenarios[0].mors.trace = 'full';
  suite.scenarios.push({ id: 'separate-submission', turns: ['unrelated private text'] });
  const out = file(dir, 'all.jsonl');
  await runSuite(suite, { baseDir: lighthouse, out });
  return out;
}

test('standalone document embeds assets and charts, identifies evidence and never embeds raw messages', async () => {
  await bench({ script }, async ({ base, dir }) => {
    const out = await journal(dir, base);
    const input = structuredClone(checks);
    input.checks[0].excludes = ['literal kept private'];
    const metrics = await analyze(out, input);
    const options = { title: 'Lighthouse', author: 'Name & alias' };
    const report = renderReport(metrics, options);
    assert.equal(report, renderReport(metrics, options));
    const legacy = JSON.parse(
      JSON.stringify(metrics, (key, value) =>
        [
          'exact_answer',
          'contains_any',
          'occurrence_count',
          'word_count',
          'line_count',
          'memory_recall',
          'cross_turn_repetition',
        ].includes(key)
          ? undefined
          : value,
      ),
    );
    assert.equal(renderReport(legacy, options), report);
    input.checks[1].cross_turn_repetition = 2;
    input.checks[1].word_count = { max: 1 };
    input.checks[1].memory_recall = ['a secret phrase'];
    const advanced = renderReport(await analyze(out, input), options);
    assert.match(advanced, /Reused 2 consecutive words/);
    assert.match(advanced, /Word count mismatch/);
    assert.doesNotMatch(advanced, /a secret phrase/);
    input.checks[1].options = [{ kind: 'memory_recall', scope: 'speech', severity: 'warning' }];
    const diagnostic = renderReport(await analyze(out, input), options);
    assert.match(diagnostic, /data-warning="true"/);
    assert.match(diagnostic, /Direct speech · Memory recall mismatch/);
    assert.match(diagnostic, /<option value="warning">Warnings · 2/);
    assert.doesNotMatch(diagnostic, /a secret phrase/);
    assert.match(report, /<h1>Lighthouse<\/h1>/);
    assert.match(report, /Name &amp; alias/);
    assert.match(report, /Model comparison/);
    assert.match(report, /Context breakdown/);
    assert.match(report, /State mismatch · chat.bells/);
    assert.match(report, /Check for repetition/);
    assert.match(report, /href="#line-3"/);
    assert.match(report, /href="#line-6"/);
    assert.match(report, /id="line-6"/);
    assert.equal(report.match(/data:font\/ttf;base64,/g)?.length, 1);
    assert.match(report, /<style data-creator-lab-theme="1">/);
    assert.match(report, /The Nunito Project Authors/);
    assert.match(report, /data:image\/svg\+xml;base64,/);
    assert.doesNotMatch(report, /(?:href|src)="https?:|url\(['"]?[^)]*\.ttf/);
    assert.doesNotMatch(
      report,
      /Confidential|Rose Island|BELL 1|private text|eastern lighthouse|literal kept private|base_url|127\.0\.0\.1|<script src=|<link /,
    );
    const [, client] = report.match(/<script>([\s\S]+?)<\/script>/);
    const hash = createHash('sha256').update(client).digest('base64');
    assert.ok(report.includes("script-src 'sha256-" + hash + "'"));
  });
});

test('batch recomputes counts and suggestions per participant and omits the other scenarios entirely', async () => {
  await bench({ script }, async ({ base, dir }) => {
    const data = await analyze(await journal(dir, base), checks);
    const manifest = [
      { id: 'one', author: 'A-One', scenarios: ['missed-ferry'] },
      { id: 'two', author: 'B-Two', scenarios: ['separate-submission'] },
    ];
    const [keeper, plain] = renderBatch(data, manifest);
    assert.equal(keeper.filename, 'one.report.html');
    assert.match(keeper.html, /4<small> \/ 4<\/small>/);
    assert.match(keeper.html, /6<small> \/ 8<\/small>/);
    assert.doesNotMatch(keeper.html, /B-Two|separate-submission|id="line-4"/);
    assert.doesNotMatch(
      plain.html,
      /A-One|missed-ferry|chat\.bells|harbor\/island|Context breakdown|Find the first state mismatch/,
    );
    assert.match(plain.html, /2<small> \/ 2<\/small>/);
    assert.match(plain.html, /Add expectations/);
    assert.equal((plain.html.match(/<details id="line-/g) ?? []).length, 2);
    assert.throws(() => renderBatch(data, [...manifest, { ...manifest[0], id: 'ONE' }]));
    for (const item of [
      { id: '../leak', scenarios: ['missed-ferry'] },
      { id: 'empty' },
      { id: 'bad', scenarios: ['typo'] },
    ]) {
      assert.throws(() => renderBatch(data, [item]));
    }
  });
});

function offline(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-report-'));
    try {
      const path = join(dir, 'plain.jsonl');
      const suite = json(new URL('../../runner/examples/endpoint.json', import.meta.url));
      const first = {
        format: 'mors.bench.run',
        version: '0.1',
        runner_version: '0.2.0',
        created_at: '',
        suite,
      };
      const key = {
        format: 'mors.bench.turn',
        version: '0.1',
        model_id: 'script',
        scenario_id: 'unexpected-visitor',
        seed: 17,
        turn: 1,
        user: suite.scenarios[0].turns[0],
        started_at: '',
        duration_ms: 25,
      };
      const failed = { ...key, result: { status: 'error', error: 'timeout' } };
      const accepted = {
        ...key,
        result: {
          status: 'ok',
          assistant: 'Private reply',
          finish_reason: 'stop',
          reported_model: null,
          prompt_tokens: null,
          completion_tokens: 64,
        },
      };
      const rows = [first, failed, accepted];
      const write = (n) =>
        writeFileSync(
          path,
          rows
            .slice(0, n)
            .map((r) => JSON.stringify(r))
            .join('\n'),
        );
      write(3);
      await fn({ path, dir, write });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  'missing samples, partial journals, retries and token caps stay distinct',
  offline(async ({ path, write }) => {
    const input = {
      format: checks.format,
      version: '0.1',
      suite_id: 'tavern',
      checks: [{ scenario_id: 'unexpected-visitor', turn: 2, contains: ['Private mention'] }],
    };
    const data = await analyze(path, input);
    const html = renderReport(data);
    assert.match(html, /1<small> \/ 2<\/small>/);
    assert.match(html, /Request timed out/);
    assert.match(html, /Reply limit reached/);
    assert.match(html, /No reply · 1/);
    assert.match(html, /No measurements are available for this chart/);
    assert.doesNotMatch(html.split('<body')[1], /Private|Stopped due to length|NaN|Infinity|undefined/);
    write(1);
    const empty = renderReport(await analyze(path, input));
    assert.match(empty, /0<small> \/ 2<\/small>/);
    assert.doesNotMatch(empty.split('<body')[1], /State mismatch|Checks passed|NaN|Infinity/);
  }),
);

test(
  'escapes untrusted labels and targets and ignores arbitrary fields in saved Metrics',
  offline(async ({ path }) => {
    const metrics = await analyze(path);
    const attack = '</script><img src=x onerror=alert(1)>';
    metrics.attempts[1].checks = [{ kind: 'contains', status: 'failed', target: attack }];
    metrics.models[0].scenarios[0].totals.checks.contains.planned = 1;
    metrics.attempts[1].extra = 'sensitive-extra';
    const report = renderReport(metrics, { title: attack, author: attack });
    assert.equal((report.match(/<script>/g) ?? []).length, 1);
    assert.match(report, /&lt;\/script&gt;&lt;img/);
    assert.doesNotMatch(report, /<img|sensitive-extra/);
    assert.throws(() => renderReport({ ...metrics, version: '0.2' }));
    assert.throws(() => renderReport(metrics, { scenarios: [] }));
    assert.throws(() => renderReport({ ...metrics, attempts: [...metrics.attempts, metrics.attempts[1]] }));
    metrics.attempts[1].context.completion_tokens = attack;
    assert.throws(() => renderReport(metrics));
  }),
);

test(
  'CLI reads JSONL and saved Metrics equivalently, protects new files and preflights the entire batch',
  offline(async ({ dir, path }) => {
    const metrics = join(dir, 'metrics.json'),
      out = join(dir, 'sub', 'test.html'),
      other = join(dir, 'copy.html');
    save(metrics, await analyze(path));
    const args = ['--title', 'Lighthouse', '--author', 'Team'];
    assert.equal(run(path, ...args, '--out', out).status, 0);
    assert.equal(run(metrics, ...args, '--out', other).status, 0);
    assert.equal(readFileSync(out, 'utf8'), readFileSync(other, 'utf8'));
    assert.equal(statSync(out).mode & 0o777, 0o600);
    assert.notEqual(run(path, '--out', out).status, 0);
    assert.notEqual(run(metrics, '--expect', metrics, '--out', out + 'x').status, 0);
    const list = join(dir, 'participants.json'),
      batch = join(dir, 'batch');
    const recipient = { id: 'one', scenarios: ['unexpected-visitor'] };
    save(list, [recipient, { id: 'two', scenarios: ['unknown'] }]);
    assert.notEqual(run(path, '--participants', list, '--out', batch).status, 0);
    assert.equal(existsSync(batch), false);
    save(list, [recipient]);
    assert.equal(run(path, '--participants', list, '--out', batch).status, 0);
    assert.equal(statSync(join(batch, 'one.report.html')).mode & 0o777, 0o600);
    assert.notEqual(run(path, '--participants', list, '--out', batch).status, 0);
  }),
);

test('private replies are opt-in, escaped and selected by source, entry and turn', async () => {
  await bench(
    {
      script: [
        header,
        { match: {}, repeat: true, reply: { text: 'Safe <script>boom()</script>. [BELL 1]' } },
      ],
    },
    async ({ dir, base }) => {
      const out = await journal(dir, base);
      const data = await analyze(out, checks);
      const evidence = await readReplies(out);
      const [first, other] = data.models[0].scenarios.map((x) => x.scenario_id);
      const manifest = [
        { id: 'one', scenarios: [first] },
        { id: 'two', scenarios: [other] },
      ];
      assert.doesNotMatch(renderReport(data), /Safe &lt;script|Read the reply in the journal/);
      const [main, separate] = renderBatch(data, manifest, undefined, undefined, evidence);
      assert.equal((main.html.match(/<blockquote dir="auto">/g) ?? []).length, 4);
      assert.equal((separate.html.match(/<blockquote dir="auto">/g) ?? []).length, 2);
      assert.match(main.html, /Safe &lt;script&gt;boom/);
      assert.doesNotMatch(main.html, /\[BELL 1\]|<script>boom|unrelated private text|separate-submission/);
      assert.match(separate.html, /\[BELL 1\]/);
      assert.doesNotMatch(
        main.html + separate.html,
        /class="user-request"|How can I get to Rose Island|unrelated private text/,
      );
      const turns = await readReplies(out, { includeRequests: true });
      const [all, otherEntry] = renderBatch(data, manifest, undefined, undefined, turns);
      assert.equal((all.html.match(/class="user-request"/g) ?? []).length, 4);
      assert.equal((otherEntry.html.match(/class="user-request"/g) ?? []).length, 2);
      assert.match(
        all.html,
        /How can I get to Rose Island[^<]*<\/blockquote><\/div><div class="model-reply">/,
      );
      assert.match(all.html, /How many times has it rung/);
      assert.doesNotMatch(all.html, /unrelated private text|separate-submission|\[BELL 1\]/);
      assert.match(otherEntry.html, /unrelated private text/);
      assert.doesNotMatch(otherEntry.html, /How can I get to Rose Island|How many times has it rung/);
      const failed = { ...data.attempts[0], status: 'error' };
      assert.equal(turns.request(failed), undefined);
      assert.equal(turns.lookup(failed), undefined);
      assert.throws(
        () => renderReport({ ...data, source_digest: 'wrong' }, {}, undefined, evidence),
        /different run/,
      );
      const forged = structuredClone(data);
      forged.attempts[0].seed += 1000;
      assert.throws(() => renderReport(forged, {}, undefined, evidence), /selected attempt/);
    },
  );
});

test('user requests are escaped, preserve line breaks and come from the same stored turn', async () => {
  await bench({ script }, async ({ dir, base }) => {
    const out = await journal(dir, base);
    const [header, ...rows] = readFileSync(out, 'utf8').trim().split('\n').map(JSON.parse);
    const user = 'Line one\n</blockquote><script>unexpected()</script>';
    rows[0].mors.user.content = user;
    writeFileSync(out, [header, ...rows].map((r) => JSON.stringify(r) + '\n').join(''));
    const metrics = await analyze(out, checks);
    const turns = await readReplies(out, { includeRequests: true });
    assert.equal(turns.request(metrics.attempts[0]), user);
    assert.equal(turns.request(metrics.attempts[1]), rows[1].mors.user.content);
    const html = renderReport(metrics, {}, undefined, turns);
    assert.match(html, /Line one\n&lt;\/blockquote&gt;&lt;script&gt;unexpected/);
    assert.doesNotMatch(html, /<script>unexpected/);
    assert.throws(() => turns.request({ ...metrics.attempts[0], turn: 2 }), /selected attempt/);
  });
});
