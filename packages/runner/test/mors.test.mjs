import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { bench, header } from '../../endpoint/test/helpers.mjs';
import { exportTraces, inspect, runSuite, transcripts, validateSuite } from '../dist/runner.js';

const example = fileURLToPath(new URL('../examples/lighthouse/', import.meta.url));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const records = (out) =>
  readFileSync(out, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const reply = { match: {}, repeat: true, reply: { text: 'I ring once. [BELL 1]' } };
function setup(dir, base) {
  const baseDir = join(dir, 'copy');
  cpSync(example, baseDir, { recursive: true });
  const suite = json(join(baseDir, 'suite.json'));
  suite.models[0].base_url = base;
  return { suite, config: suite.scenarios[0].mors, options: { baseDir, out: join(dir, 'results.jsonl') } };
}

test('Engine assembles the actual wire prompt, applies captures once and isolates model/seed histories', async () => {
  await bench({ script: [header, reply] }, async ({ base, dir, captures }) => {
    const { suite, options } = setup(dir, base);
    suite.seeds = [17, 19];
    suite.models.push({ ...suite.models[0], id: 'other', model: 'bench-aux' });
    const summary = await runSuite(suite, options);
    assert.equal(summary.completed, 4);
    const [manifest, ...rows] = records(options.out);
    assert.equal(manifest.assets[0].greeting, 'Mira opens the door a crack. “You’re late, Rowan.”');
    const sent = captures().map((c) => c.request.normalized.messages);
    assert.equal(sent.length, 8);
    for (const [i, messages] of sent.entries()) {
      const prompt = messages.map((m) => m.content).join('\n');
      assert.match(prompt, /Play Mira.*Rowan.*single sentence/);
      assert.match(prompt, /eastern lighthouse/);
      assert.match(prompt, /repairs fishing nets/);
      assert.match(prompt, /hold the ladder/);
      assert.match(prompt, /late, Rowan/);
      const { trace, assistant } = rows[i].mors;
      assert.equal(trace.run.includes_text, false);
      assert.equal(trace.run.seed, String(rows[i].seed));
      assert.equal(trace.run.settings.context_limit, 3840);
      assert.equal(trace.turns[0].commit.status, 'committed');
      assert.doesNotMatch(JSON.stringify(trace), /I ring once|eastern lighthouse|Rose Island/);
      assert.equal(rows[i].result.assistant, reply.reply.text);
      assert.equal(assistant.content, 'I ring once.');
      if (i % 2 === 0) {
        assert.match(prompt, /Bell count: 0/);
        assert.match(prompt, /bell rings three times/);
        assert.equal(trace.turns[0].entries[0].result, 'delivered');
        assert.deepEqual(assistant.activated, ['harbor/island']);
      } else {
        assert.match(prompt, /Bell count: 1/);
        assert.doesNotMatch(prompt, /bell rings three times/);
        assert.equal(messages.at(-2).content, 'I ring once.');
      }
    }
    const chats = await transcripts(options.out);
    assert.equal(chats[0].messages[0].content, manifest.assets[0].greeting);
    assert.equal(chats[0].messages[2].content, 'I ring once.');
    const output = join(dir, 'traces');
    assert.deepEqual(await exportTraces(options.out, output), { exported: 8 });
    assert.equal(readdirSync(output).length, 8);
    assert.deepEqual(json(join(output, '1-bench-missed-ferry-17-1.trace.json')), rows[0].mors.trace);
    await assert.rejects(exportTraces(options.out, output), { code: 'EEXIST' });
  });
});

test('failed attempts get a discarded Trace; resume restores transformed user and assistant commits exactly once', async () => {
  await bench(
    {
      script: [
        header,
        { match: { call: 1 }, reply: reply.reply },
        { match: { call: 3 }, reply: reply.reply },
      ],
    },
    async ({ base, dir, captures }) => {
      const { suite, config, options } = setup(dir, base);
      config.trace = 'full';
      const preset = join(options.baseDir, config.preset);
      const source = json(preset);
      source.captures.push({ ...source.captures[0], id: 'userbell', source: 'user' });
      writeFileSync(preset, JSON.stringify(source));
      suite.scenarios[0].turns[0] += ' [BELL 2]';
      assert.equal((await runSuite(suite, options)).failed, 1);
      const [, ok, bad] = records(options.out);
      assert.ok(ok.mors.trace.run.includes_text);
      assert.match(JSON.stringify(ok.mors.trace), /eastern lighthouse/);
      assert.doesNotMatch(ok.mors.user.content, /BELL/);
      assert.equal(bad.mors.trace.turns[0].commit.status, 'discarded');
      assert.ok(!bad.mors.assistant);
      const resumed = await runSuite(suite, { ...options, resume: true });
      assert.equal(resumed.completed, 1);
      assert.equal(resumed.failed_attempts, 1);
      const calls = captures();
      assert.equal(calls.length, 3);
      assert.deepEqual(calls[1].request.normalized.messages, calls[2].request.normalized.messages);
      assert.match(calls[2].request.normalized.messages[0].content, /Bell count: 3/);
      assert.equal((await transcripts(options.out))[0].messages.length, 5);
      assert.equal((await exportTraces(options.out, join(dir, 'traces'))).exported, 3);
    },
  );
});

test('preflight rejects bad inputs before the first request and fingerprints every referenced file on resume', async () => {
  await bench({ script: [header, reply] }, async ({ base, dir, captures }) => {
    const { suite, options, config } = setup(dir, base);
    for (const patch of [
      { preset: 'missing.json' },
      { card: config.preset },
      { preset: config.card },
      { greeting: 7 },
      { lorebooks: [{ ...config.lorebooks[0], path: config.card }] },
      { lorebooks: [...config.lorebooks, ...config.lorebooks] },
    ]) {
      const bad = structuredClone(suite);
      bad.scenarios.push({ ...bad.scenarios[0], id: 'bad', mors: { ...config, ...patch } });
      await assert.rejects(runSuite(bad, options));
      assert.equal(existsSync(options.out), false);
    }
    assert.equal(captures().length, 0);
    const stop = new AbortController();
    await runSuite(suite, { ...options, signal: stop.signal, onTurn: () => stop.abort() });
    const snapshot = readFileSync(options.out);
    for (const file of [config.preset, config.card, config.lorebooks[0].path]) {
      const path = join(options.baseDir, file);
      const before = readFileSync(path, 'utf8');
      writeFileSync(path, before + ' ');
      await assert.rejects(runSuite(suite, { ...options, resume: true }), /input file changed/);
      writeFileSync(path, before);
      assert.deepEqual(readFileSync(options.out), snapshot);
    }
    assert.equal(captures().length, 1);
    assert.equal((await runSuite(suite, { ...options, resume: true })).completed, 1);
    assert.match(captures()[1].request.normalized.messages[0].content, /Bell count: 1/);
    const rows = records(options.out);
    delete rows[1].mors;
    writeFileSync(options.out, rows.map((r) => JSON.stringify(r)).join('\n'));
    await assert.rejects(inspect(options.out), /Inconsistent/);
  });
});

function chunk(type, key, card) {
  const payload = Buffer.concat([
    Buffer.from(key + '\0'),
    Buffer.alloc(type === 'iTXt' ? 4 : 0),
    Buffer.from(Buffer.from(JSON.stringify(card)).toString('base64')),
  ]);
  const data = Buffer.concat([Buffer.from(type), payload]);
  const size = Buffer.alloc(4),
    crc = Buffer.alloc(4);
  size.writeUInt32BE(payload.length);
  crc.writeUInt32BE(crc32(data));
  return Buffer.concat([size, data, crc]);
}

test('PNG V3 takes precedence, with alternate greeting, state seeds and embedded native Lore', async () => {
  await bench({ script: [header, reply] }, async ({ base, dir, captures }) => {
    const { suite, options, config } = setup(dir, base);
    const book = json(join(options.baseDir, config.lorebooks[0].path));
    const data = json(join(options.baseDir, config.card)).data;
    data.character_book = book;
    data.extensions.mors_state = {
      seeds: [{ var: 'chat.bells', value: 1 }],
      greetings: { 1: [{ var: 'chat.bells', value: 5 }] },
    };
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    );
    config.card = 'character.png';
    config.greeting = 1;
    delete config.lorebooks;
    writeFileSync(
      join(options.baseDir, config.card),
      Buffer.concat([
        image.subarray(0, -12),
        chunk('tEXt', 'chara', { name: 'Legacy' }),
        chunk('iTXt', 'ccv3', { spec: 'chara_card_v3', data }),
        image.subarray(-12),
      ]),
    );
    await runSuite(suite, options);
    const sent = captures()[0].request.normalized.messages;
    assert.match(sent[0].content, /Play Mira.*Bell count: 5/);
    assert.match(sent.at(-2).content, /beacon is out, Rowan/);
    assert.deepEqual(records(options.out)[1].mors.assistant.activated, ['embedded/island']);
    writeFileSync(join(options.baseDir, config.card), image);
    await assert.rejects(validateSuite(suite, options.baseDir), /PNG/);
  });
});

test('plain and preset-only scenarios coexist and plain 0.2.0 journals resume', async () => {
  await bench({ script: [header, reply] }, async ({ base, dir, captures }) => {
    const { suite, config, options } = setup(dir, base);
    delete config.card;
    delete config.lorebooks;
    suite.scenarios.push({ id: 'plain', turns: ['hello'] });
    await runSuite(suite, options);
    const rows = records(options.out);
    assert.ok(rows[1].mors.trace);
    assert.equal(rows[3].mors, undefined);
    assert.deepEqual(captures()[2].request.normalized.messages, [{ role: 'user', content: 'hello' }]);
    const old = rows[0];
    delete old.assets;
    old.suite.scenarios.shift();
    old.runner_version = '0.2.0';
    writeFileSync(options.out, JSON.stringify(old) + '\n');
    assert.equal((await runSuite(old.suite, { ...options, resume: true })).completed, 1);
  });
});

test('Lore 0.2 activation history and namespace effects survive an interrupted multi-book scene', async () => {
  await bench({ script: [header, reply] }, async ({ base, dir, captures }) => {
    const { suite, config, options } = setup(dir, base);
    const book = {
      format: 'mors.lore',
      version: '0.2',
      book: {
        name: 'Tide',
        state: { namespace: 'tide', variables: [{ name: 'value', type: 'number', default: 0 }] },
      },
      entries: [
        {
          id: 'rise',
          content: 'The tide is rising.',
          activation: { mode: 'always', when: "activations('rise') == 0" },
          effects: [{ op: 'add', var: 'state.tide.value', value: 1 }],
        },
        {
          id: 'high',
          content: 'The jetty is underwater.',
          activation: { mode: 'always', when: 'state.tide.value == 1' },
        },
      ],
    };
    writeFileSync(join(options.baseDir, 'tide.json'), JSON.stringify(book));
    config.lorebooks.push({ binding: 'water', kind: 'chat', path: 'tide.json' });
    const pause = new AbortController();
    await runSuite(suite, { ...options, signal: pause.signal, onTurn: () => pause.abort() });
    await runSuite(suite, { ...options, resume: true });
    const [, first, second] = records(options.out);
    assert.ok(first.mors.assistant.activated.includes('water/rise'));
    assert.deepEqual(second.mors.assistant.activated, ['water/high']);
    const prompt = JSON.stringify(captures()[1].request.normalized.messages);
    assert.match(prompt, /jetty is underwater/);
    assert.doesNotMatch(prompt, /tide is rising/);
  });
});
