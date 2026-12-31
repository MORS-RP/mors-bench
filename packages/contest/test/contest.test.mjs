import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, existsSync, readFileSync, statSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { bench, header, listen, close } from '../../endpoint/test/helpers.mjs';
import { planContest, runContest, finishContest } from '../dist/contest.js';

const txt = (f) => readFileSync(f, 'utf8');
const read = (f) => JSON.parse(txt(f));
const write = (f, v) => writeFileSync(f, JSON.stringify(v));
const fixture = fileURLToPath(new URL('../examples/', import.meta.url));
function setup(fn) {
  return async () =>
    bench(
      { script: [header, { match: {}, repeat: true, reply: { text: 'Private model text. [BELL 1]' } }] },
      async ({ base, dir, captures }) => {
        const folder = join(dir, 'assets');
        cpSync(fixture, folder, { recursive: true });
        const file = join(dir, 'contest.json');
        const manifest = read(join(folder, 'contest.json'));
        manifest.suite = 'assets/suite.json';
        manifest.expectations = 'assets/checks.json';
        for (const e of manifest.entries) e.mors.card = 'assets/' + e.mors.card;
        const suiteFile = join(folder, 'suite.json');
        const suite = read(suiteFile);
        suite.models[0].base_url = base;
        const save = () => {
          write(file, manifest);
          write(suiteFile, suite);
        };
        save();
        const out = join(dir, 'round');
        const review = join(out, 'review');
        const finish = join(dir, 'final');
        const key = () => read(join(review, 'private.judge-key.json'));
        const submit = (n, rate, comment = () => '', name = n + '.ballot.json') => {
          const packet = key().packets[n];
          const items = packet.items.map(({ token, line }) => {
            const value = rate(line);
            return {
              token,
              scores:
                value === null ? null : { voice: value, agency: value, continuity: value, prose: value },
              comment: value === null ? '' : comment(line),
            };
          });
          write(join(review, 'returned', name), {
            format: 'mors.bench.ballot',
            version: '0.1',
            packet: packet.id,
            items,
          });
        };
        await fn({ file, manifest, save, suite, out, review, finish, key, submit, folder, captures });
      },
    );
}

test(
  'plan validates every entry and shared check before inference',
  setup(async ({ file, manifest, save, suite, out, folder, captures }) => {
    const [a, b] = manifest.entries;
    assert.equal((await planContest(file)).turns, 4);
    b.id = a.id.toUpperCase();
    save();
    await assert.rejects(runContest(file, { out }), /Duplicate/);
    b.id = '../escape';
    save();
    await assert.rejects(planContest(file), /manifest/);
    b.id = 'safe';
    b.mors.models = [];
    save();
    await assert.rejects(planContest(file), /manifest/);
    delete b.mors.models;
    manifest.min_reviews = 3;
    save();
    await assert.rejects(planContest(file), /panel/);
    manifest.min_reviews = 1;
    b.mors.card = 'assets/missing';
    save();
    await assert.rejects(runContest(file, { out }), /Scenario/);
    assert.equal(existsSync(out), false);
    b.mors = {
      preset: 'assets/keeper.mors.json',
      card: 'assets/ledger.json',
      lorebooks: [{ path: 'assets/harbor.mors.json', kind: 'character', binding: 'harbor' }],
    };
    suite.seeds.push(21);
    suite.models.push({ ...suite.models[0], id: 'second' });
    suite.scenarios.push({ ...suite.scenarios[0], id: 'second' });
    save();
    assert.deepEqual(await planContest(file), {
      turns: 32,
      conversations: 16,
      judges: 2,
      entries: 2,
      models: 2,
      replies_per_sheet: 32,
      min_reviews: 1,
    });
    const checks = read(join(folder, 'checks.json'));
    checks.checks[0].turn = 99;
    write(join(folder, 'checks.json'), checks);
    await assert.rejects(planContest(file), /scenario turn/);
    assert.equal(captures().length, 0);
  }),
);

test(
  'interruption withholds sheets, resumes only missing turns and freezes the roster',
  setup(async ({ file, manifest, save, out, review, captures }) => {
    const stop = new AbortController();
    const first = await runContest(file, { out, signal: stop.signal, onTurn: () => stop.abort() });
    assert.equal(first.sheets, 0);
    assert.equal(first.summary.successful_turns, 1);
    assert.ok(!existsSync(review));
    manifest.title = 'Changed';
    save();
    await assert.rejects(runContest(file, { out, resume: true }), /changed/);
    manifest.title = 'The Last Ferry';
    save();
    assert.equal((await runContest(file, { out, resume: true })).sheets, 2);
    assert.equal(captures().length, 4);
    await assert.rejects(runContest(file, { out, resume: true }), /issued/);
    await assert.rejects(runContest(file, { out }), /EEXIST/);
    assert.equal(readdirSync(join(review, 'sheets')).length, 2);
    const sheet = txt(join(review, 'sheets/sheet-001.judge.html'));
    assert.match(sheet, /Blind review/);
    assert.match(sheet, /Private model text/);
    assert.doesNotMatch(
      sheet,
      /Demo author|The Last Ferry|The Brass Key|entry-01|entry-1\.scene|chat\.bells|bench-main|127\.0\.0\.1/,
    );
  }),
);

test(
  'empty, draft, duplicate and incomplete panels cannot award places',
  setup(async ({ file, out, finish, review, submit }) => {
    await runContest(file, { out });
    const preview = finish + '-preview';
    assert.equal((await finishContest(out, { out: preview, preview: true })).below_minimum, 4);
    assert.equal(read(join(preview, 'gaps.contest-private.json')).length, 4);
    assert.ok(
      read(join(preview, 'results.standings.json')).entries.every((e) => e.score === null && e.rank === null),
    );
    assert.match(txt(join(preview, 'reports/entry-01.report.html')), /Awaiting ratings/);
    await assert.rejects(finishContest(out, { out: finish }), /Received 0/);
    submit(0, () => 4);
    await assert.rejects(finishContest(out, { out: finish }), /Received 1/);
    const partial = finish + '-partial';
    await finishContest(out, { out: partial, preview: true });
    assert.ok(
      read(join(partial, 'results.standings.json')).entries.every((e) => e.score === 4 && e.rank === null),
    );
    submit(
      0,
      () => 2,
      () => '',
      'copy.ballot.json',
    );
    await assert.rejects(finishContest(out, { out: finish }), /Duplicate/);
    renameSync(join(review, 'returned/copy.ballot.json'), join(review, 'returned/vote.draft.json'));
    await assert.rejects(finishContest(out, { out: finish }), /Only completed/);
    assert.equal(existsSync(finish), false);
  }),
);

test(
  'minimum ratings apply per reply, skips never become zeros',
  setup(async ({ file, out, finish, submit, manifest, save }) => {
    manifest.min_reviews = 2;
    save();
    await runContest(file, { out });
    submit(0, () => 4);
    submit(1, (line) => (line === 3 ? null : 2));
    await assert.rejects(finishContest(out, { out: finish }), /below the review minimum/);
    const preview = finish + '-preview';
    const info = await finishContest(out, { out: preview, preview: true });
    assert.equal(info.below_minimum, 1);
    assert.equal(read(join(preview, 'gaps.contest-private.json'))[0].line, 3);
    assert.equal(read(join(preview, 'results.standings.json')).entries[0].score, 3.5);
    submit(1, () => 2);
    await finishContest(out, { out: finish });
    assert.deepEqual(
      read(join(finish, 'results.standings.json')).entries.map((r) => r.score),
      [3, 3],
    );
  }),
);

test(
  'same rounded score shares a place, checks stay separate, reports isolate private comments',
  setup(async ({ file, manifest, save, out, finish, submit, folder, suite }) => {
    manifest.entries.push({
      ...manifest.entries[0],
      id: 'entry-03',
      title: '<script>bad()</script>',
      author: 'Third author',
    });
    const checkFile = join(folder, 'checks.json');
    const config = read(checkFile);
    config.checks[0].exact_answer = 'Never spoken';
    config.checks[0].options = [{ kind: 'exact_answer', scope: 'speech', severity: 'warning' }];
    write(checkFile, config);
    suite.models.push({ ...suite.models[0], id: 'other' });
    save();
    await runContest(file, { out });
    renameSync(folder, folder + '-archived');
    const rate = (line) => [1, 5, 4, 4, 2, 2][(line - 2) % 6];
    const comments = (line) =>
      ['Alpha note <img>', 'Beta note', 'Other note'][Math.floor(((line - 2) % 6) / 2)];
    submit(0, rate, comments);
    submit(1, (line) => (rate(line) === 5 ? null : rate(line) === 1 ? 5 : rate(line)));
    await finishContest(out, { out: finish });
    const result = read(join(finish, 'results.standings.json'));
    assert.deepEqual(
      result.entries.map((e) => e.rank),
      [1, 1, 3],
    );
    assert.deepEqual(
      result.entries.map((e) => e.score),
      [4, 4, 2],
    );
    assert.equal(result.entries[0].models.length, 2);
    assert.equal(result.entries[0].models[1].score, 4);
    assert.equal(result.entries[0].technical.planned, 8);
    assert.deepEqual(result.entries[0].technical.diagnostics, { warnings: 2, known: 2, planned: 2 });
    assert.equal(result.entries[0].models[0].technical.diagnostics.warnings, 1);
    assert.equal(result.entries[0].ratings, 6);
    const html = txt(join(finish, 'results.standings.html'));
    assert.match(html, /&lt;script&gt;bad/);
    assert.match(html, /<td data-label="Warnings">2 \/ 2/);
    assert.doesNotMatch(
      html + JSON.stringify(result),
      /Demo author|Third author|Alpha note|Beta note|Other note|Private model text|127\.0\.0\.1|source_digest|\.ballot|chat\.bells|[а-яА-Я]/,
    );
    assert.ok(!html.includes('<script>bad()'));
    const personal = join(finish, 'reports/entry-01.report.html');
    const report = txt(personal);
    assert.match(report, /Place 1 of 3/);
    assert.match(report, /Jury score · 4\.00/);
    assert.match(report, /Alpha note &lt;img&gt;/);
    assert.doesNotMatch(
      report,
      /Beta note|Other note|Demo author B|entry-2\.scene|The Tide Ledger|Private model text|[а-яА-Я]/,
    );
    assert.equal(statSync(personal).mode & 0o777, 0o600);
    await assert.rejects(finishContest(out, { out: finish }), /EEXIST/);
  }),
);

test(
  'mismatched plan, key and changed responses are rejected before writing outputs',
  setup(async ({ file, out, finish, review, submit }) => {
    await runContest(file, { out });
    submit(0, () => 4);
    submit(1, () => 5);
    for (const f of [join(out, 'plan.contest-private.json'), join(review, 'private.judge-key.json')]) {
      const data = read(f);
      write(f, { ...data, extra: true });
      await assert.rejects(finishContest(out, { out: finish }), /changed/);
      write(f, data);
    }
    const journal = join(out, 'run.jsonl');
    writeFileSync(journal, txt(journal).replaceAll('Private model text', 'Different model text'));
    await assert.rejects(finishContest(out, { out: finish }), /changed/);
    assert.equal(existsSync(finish), false);
  }),
);

test(
  'an organizer can include stored model replies only in private reports',
  setup(async ({ file, manifest, save, out, finish }) => {
    manifest.include_replies = true;
    save();
    await runContest(file, { out });
    await finishContest(out, { out: finish, preview: true });
    const html = txt(join(finish, 'reports/entry-01.report.html'));
    assert.match(html, /Model reply/);
    assert.doesNotMatch(html, /class="user-request"|How can I get to Rose Island/);
    assert.match(html, /Private model text/);
    assert.doesNotMatch(html, /\[BELL 1\]|entry-2\.scene/);
    assert.doesNotMatch(txt(join(finish, 'results.standings.html')), /Private model text/);
  }),
);
test(
  'a round sealed before severity support can still finish with the same evidence',
  setup(async ({ file, out, finish, review }) => {
    await runContest(file, { out });
    const path = join(review, 'run.metrics.json');
    const metrics = read(path);
    const totals = [
      metrics.totals,
      ...metrics.models.flatMap((m) => [m.totals, ...m.scenarios.map((s) => s.totals)]),
    ];
    for (const t of totals) {
      delete t.checks.no_dialogue;
      for (const c of Object.values(t.checks)) {
        delete c.warnings;
        delete c.diagnostic_passed;
      }
    }
    write(path, metrics);
    await finishContest(out, { out: finish, preview: true });
    metrics.totals.checks.delivered.passed++;
    write(path, metrics);
    await assert.rejects(finishContest(out, { out: finish + '-mismatch', preview: true }), /Metrics changed/);
  }),
);

test(
  'full turns show player lines only in the selected private report',
  setup(async ({ file, manifest, save, out, finish }) => {
    manifest.include_requests = true;
    save();
    await assert.rejects(planContest(file), /require model replies/);
    manifest.include_replies = true;
    save();
    await runContest(file, { out });
    await finishContest(out, { out: finish, preview: true });
    const html = txt(join(finish, 'reports/entry-01.report.html'));
    assert.equal((html.match(/class="user-request"/g) ?? []).length, 2);
    assert.match(html, /How can I get to Rose Island[^<]*<\/blockquote><\/div><div class="model-reply">/);
    assert.match(html, /How many times has it rung/);
    assert.doesNotMatch(html, /entry-2\.scene/);
    for (const ext of ['html', 'json'])
      assert.doesNotMatch(
        txt(join(finish, 'results.standings.' + ext)),
        /How can I get to Rose Island|Private model text/,
      );
  }),
);

async function ollama(fn) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let source = '';
    for await (const chunk of req) source += chunk;
    const body = JSON.parse(source);
    calls.push(body);
    const { num_ctx, seed } = body.options;
    if (num_ctx === 16384 && seed === 82) {
      res.writeHead(503).end();
      return;
    }
    const text =
      (num_ctx === 16384 ? 'EXPERIMENT' : 'SCORED') + '-' + calls.length + ' <img onerror=alert(0)> [BELL 1]';
    res.end(
      JSON.stringify({
        done: true,
        done_reason: 'stop',
        prompt_eval_count: 70,
        eval_count: 10,
        message: { role: 'assistant', content: text },
      }),
    );
  });
  const base_url = await listen(server);
  try {
    await fn(base_url, calls);
  } finally {
    await close(server);
  }
}

test(
  'experimental context is matched, resumable and kept out of sheets, rankings and other reports',
  setup(async ({ file, manifest, suite, save, out, review, finish, key, submit }) =>
    ollama(async (base_url, calls) => {
      const m = suite.models[0];
      const x = (manifest.context_experiment = { model_id: m.id, context_tokens: 16384 });
      manifest.include_replies = true;
      manifest.include_requests = true;
      save();
      await assert.rejects(planContest(file), /Ollama/);
      Object.assign(m, {
        api: 'ollama.chat',
        base_url,
        context_tokens: 8192,
        params: { top_p: 0.88, temperature: 0.7 },
      });
      x.context_tokens = 8192;
      save();
      await assert.rejects(planContest(file), /exceed/);
      x.context_tokens = 16384;
      save();
      const planned = await planContest(file);
      assert.equal(planned.turns, 4);
      assert.equal(planned.replies_per_sheet, 4);
      assert.equal(planned.experiment.turns, 4);
      const stop = new AbortController();
      const first = await runContest(file, {
        out,
        signal: stop.signal,
        onExperimentTurn: () => stop.abort(),
      });
      assert.equal(first.sheets, 0);
      assert.equal(first.summary.successful_turns, 4);
      assert.equal(first.experiment.successful_turns, 1);
      x.context_tokens = 32768;
      save();
      await assert.rejects(runContest(file, { out, resume: true }), /changed/);
      x.context_tokens = 16384;
      save();
      const done = await runContest(file, { out, resume: true });
      assert.equal(done.sheets, 2);
      assert.equal(done.experiment.successful_turns, 4);
      assert.equal(calls.length, 8);
      for (let i = 0; i < 4; i++) {
        assert.equal(calls[i].options.num_ctx, 8192);
        assert.deepEqual(calls[i + 4].options, { ...calls[i].options, num_ctx: 16384 });
        assert.equal(calls[i + 4].model, calls[i].model);
        if (i % 2 === 0) assert.deepEqual(calls[i + 4].messages, calls[i].messages);
        assert.doesNotMatch(JSON.stringify(calls[i + 4]), /SCORED-/);
      }
      assert.equal(key().packets[0].items.length, 4);
      assert.doesNotMatch(txt(join(review, 'sheets/sheet-001.judge.html')), /EXPERIMENT-|16384/);
      assert.equal((await finishContest(out, { out: finish + '-preview', preview: true })).below_minimum, 4);
      submit(0, () => 4);
      submit(1, () => 2);
      await finishContest(out, { out: finish });
      const result = read(join(finish, 'results.standings.json'));
      assert.deepEqual(result.models, [m.id]);
      assert.ok(result.entries.every((e) => e.score === 3 && e.replies === 2 && e.rank === 1));
      assert.doesNotMatch(txt(join(finish, 'results.standings.html')), /EXPERIMENT-|16K|16384/);
      const a = txt(join(finish, 'reports/entry-01.report.html'));
      assert.match(a, /8K vs 16K/);
      assert.match(a, /2 of 2 turns matched/);
      assert.match(a, /EXPERIMENT-5 &lt;img/);
      assert.match(a, /SCORED-1/);
      assert.doesNotMatch(a, /EXPERIMENT-[78]|SCORED-[34]|<img onerror/);
      const b = txt(join(finish, 'reports/entry-02.report.html'));
      assert.match(b, /EXPERIMENT-7/);
      assert.doesNotMatch(b, /EXPERIMENT-[56]|SCORED-[12]/);
      const extra = join(out, 'context-experiment.jsonl');
      writeFileSync(extra, txt(extra).replaceAll('EXPERIMENT-5', 'UNTRUSTED-5'));
      await assert.rejects(finishContest(out, { out: finish + '-tampered' }), /experiment/);
    }),
  ),
);

test(
  'missing experimental replies cannot cost ratings or expose opted-out text',
  setup(async ({ file, manifest, suite, save, out, finish, key, submit }) =>
    ollama(async (base_url) => {
      Object.assign(suite.models[0], { api: 'ollama.chat', base_url, context_tokens: 8192 });
      suite.seeds.push(82);
      manifest.context_experiment = { model_id: 'local', context_tokens: 16384 };
      save();
      const result = await runContest(file, { out });
      assert.equal(result.summary.successful_turns, 8);
      assert.equal(result.experiment.successful_turns, 4);
      assert.equal(result.experiment.failed, 2);
      assert.equal(key().packets[0].items.length, 8);
      submit(0, () => 5);
      submit(1, () => 5);
      await finishContest(out, { out: finish });
      const html = txt(join(finish, 'reports/entry-01.report.html'));
      assert.match(html, /2 of 4 turns matched/);
      assert.match(html, /Some experimental replies are unavailable/);
      assert.doesNotMatch(html, /EXPERIMENT-|SCORED-|How can I get to Rose Island/);
      assert.equal(read(join(finish, 'results.standings.json')).entries[0].score, 5);
    }),
  ),
);

function withChallenge(suite, manifest, base_url) {
  const m = suite.models[0];
  Object.assign(m, { api: 'ollama.chat', base_url, context_tokens: 8192 });
  const challenge = {
    id: 'night-shift',
    turns: ['Secret long scene. Remember the bell.', 'Which instrument?'],
    checks: [{ scenario_id: 'night-shift', turn: 2, memory_recall: ['BELL'] }],
  };
  manifest.context_experiment = { model_id: m.id, context_tokens: 16384, challenge };
  return challenge;
}

test(
  'Long Context Challenge uses separate entry histories, resumes and binds both unscored journals',
  setup(async ({ file, manifest, suite, save, out, review, finish, key, submit }) =>
    ollama(async (base, calls) => {
      const challenge = withChallenge(suite, manifest, base);
      manifest.include_replies = manifest.include_requests = true;
      challenge.checks[0].turn = 3;
      save();
      await assert.rejects(planContest(file), /turn/);
      challenge.checks[0].turn = 2;
      save();
      const plan = await planContest(file);
      assert.deepEqual(plan.challenge.contexts, [8192, 16384]);
      assert.deepEqual([plan.replies_per_sheet, plan.experiment.turns, plan.challenge.turns], [4, 4, 8]);
      const stop = new AbortController();
      const first = await runContest(file, {
        out,
        signal: stop.signal,
        onChallengeTurn: (_r, w) => {
          if (w === 'baseline') stop.abort();
        },
      });
      assert.equal(first.sheets, 0);
      assert.equal(first.challenge.baseline.successful_turns, 1);
      const original = challenge.turns[1];
      challenge.turns[1] = 'Changed';
      save();
      await assert.rejects(runContest(file, { out, resume: true }), /changed/);
      challenge.turns[1] = original;
      save();
      const done = await runContest(file, { out, resume: true });
      assert.equal(done.sheets, 2);
      assert.equal(calls.length, 16);
      for (let i = 8; i < 12; i++) {
        assert.equal(calls[i].options.num_ctx, 16384);
        assert.equal(calls[i + 4].options.num_ctx, 8192);
        assert.equal(calls[i].options.seed, calls[i + 4].options.seed);
        assert.match(JSON.stringify(calls[i]), /Secret long scene/);
        if (i % 2 === 0) assert.deepEqual(calls[i].messages, calls[i + 4].messages);
        assert.doesNotMatch(JSON.stringify(calls[i + 4]), /EXPERIMENT-/);
      }
      assert.equal(key().packets[0].items.length, 4);
      assert.doesNotMatch(
        txt(join(review, 'sheets/sheet-001.judge.html')),
        /Secret long scene|EXPERIMENT-|SCORED-1[3-6]/,
      );
      submit(0, () => 4);
      submit(1, () => 2);
      await finishContest(out, { out: finish });
      const result = read(join(finish, 'results.standings.json'));
      assert.ok(result.entries.every((e) => e.score === 3 && e.replies === 2 && e.rank === 1));
      assert.doesNotMatch(
        txt(join(finish, 'results.standings.html')),
        /Secret long scene|Long Context Challenge/,
      );
      const a = txt(join(finish, 'reports/entry-01.report.html'));
      const b = txt(join(finish, 'reports/entry-02.report.html'));
      const section = a.split('id="long-context"')[1].split('</section>')[0];
      assert.match(section, /Long Context Challenge/);
      assert.match(section, /Memory checks passed/);
      assert.match(section, /8K · Unscored/);
      assert.match(section, /16K · Unscored/);
      assert.match(section, /Secret long scene/);
      assert.match(section, /SCORED-13/);
      assert.match(section, /EXPERIMENT-9/);
      assert.doesNotMatch(section, /· Scored|SCORED-1[56]|EXPERIMENT-1[12]|<img onerror/);
      assert.doesNotMatch(b, /EXPERIMENT-9|SCORED-13/);
      for (const [name, text] of [
        ['baseline', 'SCORED-13'],
        ['larger', 'EXPERIMENT-9'],
      ]) {
        const file = join(out, 'challenge-' + name + '.jsonl'),
          content = txt(file);
        writeFileSync(file, content.replaceAll(text, 'CHANGED'));
        await assert.rejects(finishContest(out, { out: finish + '-' + name }), /experiment/);
        writeFileSync(file, content);
      }
    }),
  ),
);

test(
  'Long Context Challenge honors hidden text and partial windows without reducing jury coverage',
  setup(async ({ file, manifest, suite, save, out, finish, key }) =>
    ollama(async (base) => {
      withChallenge(suite, manifest, base);
      suite.seeds = [17, 82];
      manifest.include_replies = false;
      save();
      const done = await runContest(file, { out });
      assert.equal(done.challenge.larger.failed, 2);
      assert.equal(key().packets[0].items.length, 8);
      await finishContest(out, { out: finish, preview: true });
      const html = txt(join(finish, 'reports/entry-01.report.html'))
        .split('id="long-context"')[1]
        .split('</section>')[0];
      assert.match(html, /2 of 4 turns matched/);
      assert.match(html, /unavailable/);
      assert.doesNotMatch(html, /Secret long scene|SCORED-|EXPERIMENT-|<blockquote/);
    }),
  ),
);
