import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, statSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { analyze } from '@mors-rp/bench-metrics';
import { renderReport, renderBatch } from '@mors-rp/bench-report';
import { runSuite } from '@mors-rp/bench-runner';
import { bench, header } from '../../endpoint/test/helpers.mjs';
import { prepare, collect } from '../dist/judge.js';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const decode = (html) =>
  JSON.parse(html.match(/<script type="application\/json" id="data">([\s\S]+?)<\/script>/)[1]);
const score = (n) => ({ voice: n, prose: n, continuity: n, agency: n });
function vote(packet, rate = () => 4, comment = () => '') {
  return {
    format: 'mors.bench.ballot',
    version: '0.1',
    packet: packet.id,
    items: packet.items.map(({ token, line }) => {
      const value = rate(line);
      return {
        token,
        scores: value === null ? null : score(value),
        comment: value === null ? '' : comment(line),
      };
    }),
  };
}

function offline(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-judge-'));
    try {
      const path = join(dir, 'private.jsonl');
      const suite = read(new URL('../../runner/examples/endpoint.json', import.meta.url));
      suite.id = 'secret-event';
      suite.models[0].id = 'hidden-model';
      suite.scenarios[0].initial_messages = [{ role: 'system', content: 'private prompt' }];
      suite.scenarios.push({ id: 'other-author', turns: ['Unrelated scene.'] });
      const rows = [
        { format: 'mors.bench.run', version: '0.1', runner_version: '0.2.0', created_at: '', suite },
      ];
      for (const scenario of suite.scenarios)
        for (const [i, user] of scenario.turns.entries()) {
          const base = {
            format: 'mors.bench.turn',
            version: '0.1',
            model_id: 'hidden-model',
            scenario_id: scenario.id,
            seed: 17,
            turn: i + 1,
            user,
            started_at: '',
            duration_ms: 42,
          };
          if (rows.length === 1) rows.push({ ...base, result: { status: 'error', error: 'timeout' } });
          rows.push({
            ...base,
            result: {
              status: 'ok',
              assistant: 'Visible ' + (i + 1) + ' </script><img src=x onerror=alert(1)>',
              reported_model: 'hidden-server-name',
              finish_reason: 'stop',
              prompt_tokens: null,
              completion_tokens: 10,
            },
          });
        }
      const save = () => writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n'));
      save();
      await fn({ path, dir, rows, save });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  'blind sheets contain only recorded dialogue, opaque per-sheet ids and no system or model fields',
  offline(async ({ path }) => {
    const { key, sheets } = await prepare(path, { judges: 2 });
    const payloads = sheets.map((s) => decode(s.html));
    for (const [i, { html }] of sheets.entries()) {
      const data = payloads[i];
      assert.deepEqual(Object.keys(data), ['packet', 'scenes']);
      assert.equal(data.scenes.length, 2);
      assert.deepEqual(
        data.scenes.flat().map((p) => p.token),
        key.packets[i].items.map((item) => item.token),
      );
      assert.deepEqual(key.packets[i].items.map((i) => i.line).sort(), [3, 4, 5]);
      assert.deepEqual(Object.keys(data.scenes[0][0]), ['token', 'user', 'reply']);
      assert.match(data.scenes.find((scene) => scene.length === 2)[1].reply, /Visible 2 <\/script>/);
      assert.doesNotMatch(
        html,
        /hidden-model|secret-event|private prompt|timeout|hidden-server-name|unexpected-visitor|other-author|base_url|127\.0\.0\.1|<img|source_digest/,
      );
      const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
      assert.ok(html.includes('sha256-' + createHash('sha256').update(script).digest('base64')));
      assert.ok(!html.includes(key.source_digest));
    }
    assert.notEqual(payloads[0].packet, payloads[1].packet);
    assert.notEqual(payloads[0].scenes[0].length, payloads[1].scenes[0].length);
    assert.equal(new Set(payloads.flatMap((p) => p.scenes.flat().map((t) => t.token))).size, 6);
    assert.notEqual((await prepare(path)).key.packets[0].id, payloads[0].packet);
  }),
);

test('stored MORS text replaces raw replies, captures and full trace metadata', async () => {
  await bench(
    { script: [header, { match: {}, repeat: true, reply: { text: 'Only this line. [BELL 1]' } }] },
    async ({ base, dir }) => {
      const baseDir = fileURLToPath(new URL('../../runner/examples/lighthouse/', import.meta.url));
      const suite = read(join(baseDir, 'suite.json'));
      suite.models[0].base_url = base;
      suite.scenarios[0].mors.trace = 'full';
      suite.seeds.push(19);
      const out = join(dir, 'full.jsonl');
      await runSuite(suite, { baseDir, out });
      const { sheets } = await prepare(out);
      const html = sheets[0].html;
      assert.doesNotMatch(
        html,
        /BELL 1|harbor\/island|mira\.json|eastern lighthouse|missed-ferry|chat\.bells|bench-main|mors\.trace/,
      );
      const data = decode(html);
      assert.equal(data.scenes.length, 2);
      assert.deepEqual(
        data.scenes.map((s) => s.length),
        [2, 2],
      );
      assert.ok(data.scenes.flat().every((t) => t.reply === 'Only this line.'));
    },
  );
});

test(
  'rejects duplicate, invalid, partial and foreign ballots and rejects damaged keys',
  offline(async ({ path, rows, save }) => {
    const { key } = await prepare(path, { judges: 2 });
    const ballot = vote(key.packets[0]);
    assert.throws(() => collect(key, []));
    assert.throws(() => collect(key, [ballot, ballot]));
    for (const change of [
      (b) => b.items.pop(),
      (b) => (b.items[0].scores.voice = 6),
      (b) => (b.items[1].scores.agency = 1.5),
      (b) => delete b.items[0].scores.prose,
      (b) => (b.items[0].token = b.items[1].token),
      (b) => (b.items[0].token = key.packets[1].items[0].token),
      (b) => (b.items[0].comment = 'x'.repeat(1501)),
      (b) => (b.items[0].judge = 'leak'),
      (b) => (b.packet = 'f'.repeat(32)),
      (b) => (b.format = 'mors.bench.draft'),
      (b) => {
        b.items[0].scores = null;
        b.items[0].comment = 'not shared';
      },
    ]) {
      const copy = structuredClone(ballot);
      change(copy);
      assert.throws(() => collect(key, [copy]));
    }
    const broken = structuredClone(key);
    broken.packets[1].items[0].line = broken.packets[1].items[1].line;
    assert.throws(() => collect(broken, [ballot]));
    await assert.rejects(prepare(path, { judges: 0 }));
    await assert.rejects(prepare(path, { scenarios: ['missing'] }));
    rows.splice(2);
    save();
    await assert.rejects(prepare(path), /No successful/);
  }),
);

test(
  'equal reply weights, explicit skips, per-author privacy and escaped comments survive feedback import',
  offline(async ({ path, rows, save }) => {
    const { key } = await prepare(path, { judges: 3 });
    const one = vote(
      key.packets[0],
      (line) => (line === 3 ? 1 : 5),
      (line) => (line === 5 ? 'Other private note' : 'Useful <script>attack()</script>'),
    );
    const two = vote(key.packets[1], (line) => (line === 3 ? 3 : null));
    const jury = collect(key, [one, two]);
    assert.equal(jury.received, 2);
    assert.equal(jury.assigned, 3);
    assert.ok(!JSON.stringify(jury).includes(one.packet));
    assert.deepEqual(
      jury.items.map((i) => i.votes.length),
      [2, 1, 1],
    );
    const metrics = await analyze(path);
    const [a, b] = renderBatch(
      metrics,
      [
        { id: 'one', scenarios: ['unexpected-visitor'] },
        { id: 'two', scenarios: ['other-author'] },
      ],
      jury,
    );
    assert.match(a.html, /3\.5 \/ 5/);
    assert.match(a.html, /Ballots returned · 2 of 3/);
    assert.match(a.html, /href="#line-3"/);
    assert.match(a.html, /Useful &lt;script&gt;/);
    assert.match(a.html, /Jury ratings for this reply · 2/);
    assert.doesNotMatch(a.html, /Other private note|<script>attack|other-author|Visible 1/);
    assert.ok(!a.html.includes(one.packet));
    assert.match(b.html, /Other private note/);
    assert.doesNotMatch(b.html, /Useful|unexpected-visitor/);
    assert.doesNotMatch(renderReport(metrics), /Jury scores/);
    assert.throws(() => renderReport({ ...metrics, source_digest: undefined }, {}, jury), /Rebuild/);
    for (const change of [
      (j) => (j.items[0].line = 2),
      (j) => j.items.push(j.items[0]),
      (j) => (j.items[0].votes[0].scores.voice = -2),
    ]) {
      const copy = structuredClone(jury);
      change(copy);
      assert.throws(() => renderReport(metrics, {}, copy));
    }
    rows[2].result.assistant = 'different response, identical ids';
    save();
    const other = await analyze(path);
    assert.throws(() => renderReport(other, {}, jury), /different run/);
  }),
);

test(
  'scoped, all-skipped sheets show no grade and unrelated recipients see no jury data',
  offline(async ({ path }) => {
    const { key, sheets } = await prepare(path, { scenarios: ['other-author'] });
    assert.equal(key.packets[0].items.length, 1);
    assert.doesNotMatch(sheets[0].html, /shut the door/);
    const jury = collect(key, [vote(key.packets[0], () => null)]);
    const metrics = await analyze(path);
    assert.doesNotMatch(renderReport(metrics, { scenarios: ['unexpected-visitor'] }, jury), /Jury scores/);
    const html = renderReport(metrics, { scenarios: ['other-author'] }, jury);
    assert.match(html, /No scores were recorded/);
    assert.doesNotMatch(html, /class="jury-score"/);
  }),
);

test(
  'CLI separates organizer and reviewer files, refuses overwrites and accepts only returned ballots',
  offline(async ({ path, dir }) => {
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    const round = join(dir, 'round');
    const args = ['prepare', path, '--out', round];
    assert.equal(run(...args).status, 0);
    assert.notEqual(run(...args).status, 0);
    const keyFile = join(round, 'private.judge-key.json');
    const sheetFile = join(round, 'sheets/sheet-001.judge.html');
    for (const name of [keyFile, sheetFile]) assert.equal(statSync(name).mode & 0o777, 0o600);
    const results = join(dir, 'out.jury.json');
    const ballot = join(dir, 'one.ballot.json');
    writeFileSync(ballot, JSON.stringify(vote(read(keyFile).packets[0])));
    const collectArgs = ['collect', '--key', keyFile, ballot, '--out', results];
    assert.notEqual(run(...collectArgs, ballot).status, 0);
    assert.equal(existsSync(results), false);
    assert.equal(run(...collectArgs).status, 0);
    assert.equal(read(results).received, 1);
    assert.notEqual(run(...collectArgs).status, 0);
  }),
);
