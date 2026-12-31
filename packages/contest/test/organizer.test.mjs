import assert from 'node:assert/strict';
import test from 'node:test';
import { Script } from 'node:vm';
import { randomBytes, createHmac } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bench, header, listen, close } from '../../endpoint/test/helpers.mjs';
import { createLab } from '../dist/server.js';
import { desktopLaunch } from '../dist/desktop.js';
import { intakePhase } from '../dist/public-page.js';

const bridgeKey = randomBytes(32).toString('base64url');
const headers = { 'x-creator-lab': '1', 'content-type': 'application/json' };
const sample = (name) => readFileSync(new URL('../examples/' + name, import.meta.url));
function fixture(check) {
  return () =>
    bench(
      { script: [header, { match: {}, repeat: true, reply: { text: 'A reply for testing. [BELL 1]' } }] },
      async ({ base, dir, captures }) => {
        const root = join(dir, 'organizer');
        const { workspace: ws, server, jury, participants } = createLab(root, undefined, bridgeKey);
        const participantUrl = await listen(participants.server);
        const reviewUrl = await listen(jury.server);
        const url = await listen(server);
        const { challenge } = await (await fetch(url + '/health')).json();
        const launch = desktopLaunch(challenge, bridgeKey);
        const session = await fetch(url + '/api/desktop', {
          method: 'POST',
          headers,
          body: JSON.stringify({ launch }),
        });
        assert.ok(session.ok);
        const owner = { ...headers, authorization: 'Bearer ' + (await session.json()).token };
        const get = (path, extra = {}) => fetch(url + path, { headers: { ...owner, ...extra } });
        const req = async (action, options = {}, state = s) => {
          const response = await fetch(url + '/api/action', {
            method: 'POST',
            headers: owner,
            body: JSON.stringify({ action, id: state.id, version: state.version, ...options }),
          });
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
          return data;
        };
        const s = await (await get('/api/state')).json();
        const model = { ...JSON.parse(sample('suite.json')).models[0], base_url: base };
        const wait = async (id) => {
          for (let i = 0; i < 200; i++) {
            const state = await ws.state(id);
            if (state.stage !== 'running') return state;
            await delay(10);
          }
          throw Error('Run did not finish in time');
        };
        try {
          await check({
            root,
            ws,
            url,
            get,
            req,
            s,
            model,
            wait,
            captures,
            reviewUrl,
            participantUrl,
            bridgeKey,
            launch,
            owner,
          });
        } finally {
          await ws.close();
          await close(participants.server);
          await close(jury.server);
          await close(server);
        }
      },
    );
}
test(
  'the local organizer requires the owner launcher when site accounts are connected',
  fixture(async ({ s, url, launch, owner, root }) => {
    assert.throws(() => createLab(root, undefined, ''), /Restore/);
    for (const path of ['/api/state', '/api/models', '/cover?id=' + s.id, '/file?id=' + s.id]) {
      assert.equal((await fetch(url + path, { headers })).status, 403);
    }
    const post = (path, input, h = headers) =>
      fetch(url + path, { method: 'POST', headers: h, body: JSON.stringify(input) });
    assert.equal(
      (await post('/api/action', { action: 'create', title: 'Private', role: 'owner' })).status,
      403,
    );
    assert.equal((await post('/api/desktop', { launch })).status, 403);
    const { challenge } = await (await fetch(url + '/health')).json();
    assert.equal((await post('/api/desktop', { launch: desktopLaunch(challenge, secret()) })).status, 403);
    assert.equal((await post('/api/export', { path: '/file?id=' + s.id })).status, 403);
    assert.equal((await post('/api/export', { path: '/api/state' }, owner)).status, 403);
    const ticket = await (
      await post('/api/export', { path: '/file?id=' + s.id + '&kind=key' }, owner)
    ).json();
    assert.equal((await fetch(url + ticket.path)).status, 400);
    assert.equal((await fetch(url + ticket.path)).status, 403);
  }),
);
test(
  'organizer limits requests to the local UI and rejects paths, stale drafts and external models',
  fixture(async ({ get, req, url, s, model }) => {
    assert.equal((await fetch(url + '/api/state')).status, 403);
    assert.equal((await get('/api/state', { origin: 'http://example.org' })).status, 403);
    assert.equal((await get('/api/state?id=../x')).status, 400);
    assert.equal((await get('/file?id=' + s.id + '&kind=key')).status, 400);
    for (const path of [
      '/',
      '/app.js',
      '/stage.css',
      '/lab.css',
      '/mark.svg',
      '/wordmark.svg',
      '/coast.svg',
      '/nunito.ttf',
    ])
      assert.equal((await get(path)).status, 200, path);
    assert.equal((await get('/state.json')).status, 404);
    await assert.rejects(
      req('save', { draft: { ...s.draft, models: [{ ...model, base_url: 'https://example.org' }] } }),
      /suite/,
    );
    await assert.rejects(req('save', { draft: { ...s.draft, shared: { card: '../../test' } } }), /settings/);
    await assert.rejects(
      req('save', { draft: { ...s.draft, shared: { card: s.draft.shared.preset } } }),
      /file type/,
    );
    await req('save', { draft: { ...s.draft, title: 'New title' } });
    await assert.rejects(req('save', { draft: s.draft }), /another tab/);
  }),
);
test(
  'per-contest covers survive reopening, copy independently and reset without changing the draft',
  fixture(async ({ req, ws, s, root, get }) => {
    const image = Buffer.from(
      '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
      'base64',
    );
    const cover = { data: image.toString('base64'), x: 38, y: 56, zoom: 155 };
    await assert.rejects(
      req('cover', { ...cover, data: Buffer.from('<svg></svg>').toString('base64') }),
      /image/,
    );
    await assert.rejects(req('cover', { ...cover, x: -10 }), /position/);
    const saved = await req('cover', cover);
    assert.deepEqual(saved.draft, s.draft);
    assert.deepEqual(Buffer.from(await (await get('/cover?id=' + s.id)).arrayBuffer()), image);
    assert.equal((await ws.state(s.id)).cover.zoom, 155);
    const moved = await req('cover', { x: 0, y: 100, zoom: 100 }, saved);
    assert.equal(moved.cover.file, saved.cover.file);
    const copy = await req('copy', { title: 'Second' }, moved);
    assert.notEqual(copy.id, s.id);
    assert.deepEqual(ws.cover(copy.id), image);
    const restored = await req('cover', { reset: true }, copy);
    assert.ok(!restored.cover);
    assert.equal(existsSync(join(root, copy.id, copy.cover.file)), false);
    assert.deepEqual(ws.cover(s.id), image);
    assert.equal((await get('/cover?id=' + copy.id)).status, 400);
    assert.ok(!(await req('create', { title: 'Fresh' })).cover);
  }),
);
test(
  'organizer combines entry uploads with a neutral preset, validates before generation and resumes a pause',
  fixture(async ({ req, s, model, captures, wait, ws }) => {
    let draft = await req('create', { title: 'New contest' });
    const upload = async (kind, name) =>
      (await req('upload', { kind, name: '../' + name, data: sample(name).toString('base64') }, draft)).ref;
    const card = await upload('card', 'key.json'),
      preset = await upload('preset', 'keeper.mors.json'),
      lore = await upload('lore', 'harbor.mors.json');
    const entries = [
      { title: 'Card', id: 'a', card },
      { title: 'Preset', id: 'b', preset },
      { title: 'Lore', id: 'c', lorebooks: [{ file: lore, binding: 'harbor', kind: 'chat' }] },
    ];
    draft = await req(
      'save',
      { draft: { ...draft.draft, models: [model], entries, shared: { card } } },
      draft,
    );
    assert.equal((await req('plan', {}, draft)).turns, 3);
    assert.equal(captures().length, 0);
    const running = await ws.command({ action: 'run', id: draft.id, version: draft.version });
    await ws.command({ action: 'stop', id: draft.id, version: running.version });
    const paused = await wait(draft.id);
    assert.equal(paused.stage, 'paused');
    await assert.rejects(req('save', { draft: s.draft }, paused), /unavailable/);
    await req('run', {}, paused);
    const resumed = await wait(draft.id);
    assert.equal(resumed.stage, 'review', resumed.progress.error);
    assert.equal(resumed.progress.done, 3);
  }),
);
test(
  'organizer imports ballots, clears stale previews, locks final scores and shares only permitted files',
  fixture(async ({ req, s, model, root, wait, get }) => {
    const draft = await req('save', { draft: { ...s.draft, models: [model] } });
    await req('run', {}, draft);
    let state = await wait(s.id);
    assert.equal(state.stage, 'review');
    assert.equal(state.progress.done, 4);
    const file = (kind, n) => get('/file?id=' + s.id + '&kind=' + kind + '&n=' + n);
    assert.equal((await file('private.judge-key.json', 1)).status, 400);
    assert.doesNotMatch(await (await file('sheet', 1)).text(), /Demo author|The Last Ferry|entry-01/);
    const key = JSON.parse(readFileSync(join(root, s.id, 'round/review/private.judge-key.json'), 'utf8'));
    const ballots = key.packets.map(({ id, items }) => ({
      format: 'mors.bench.ballot',
      version: '0.1',
      packet: id,
      items: items.map(({ token }) => ({
        token,
        scores: { voice: 5, agency: 4, continuity: 3, prose: 4 },
        comment: 'Private feedback',
      })),
    }));
    state = await req('finish', { preview: true }, state);
    assert.equal(state.results.gaps.length, 4);
    state = await req('ballots', { ballots: [ballots[0]] }, state);
    assert.ok(!state.results);
    assert.equal((await file('report', 0)).status, 400);
    await assert.rejects(req('ballots', { ballots }, state), /already/);
    await assert.rejects(req('finish', { preview: false }, state), /Received/);
    await assert.rejects(req('ballots', { replace: 1, ballots: [ballots[1]] }, state), /match/);
    state = await req('ballots', { replace: 1, ballots: [ballots[0]] }, state);
    state = await req('ballots', { ballots: [ballots[1]] }, state);
    assert.equal(state.jury.missing, 0);
    state = await req('finish', { preview: false }, state);
    assert.equal(state.stage, 'final');
    assert.equal(state.results.table.entries[0].score, 4);
    assert.match(await (await file('report', 0)).text(), /Private feedback/);
    assert.doesNotMatch(await (await file('table', 0)).text(), /Private feedback|Demo author/);
    assert.equal((await file('report', '../x')).status, 400);
    await assert.rejects(req('ballots', { ballots }, state), /unavailable/);
    const changed = await req('cover', { reset: true }, state);
    assert.deepEqual(changed.results, state.results);
  }),
);

function webRound(check) {
  return fixture(async ({ reviewUrl, model, req, s, wait, root, ws, get, participantUrl }) => {
    const call = (secret, action, body = {}, origin = reviewUrl) =>
      fetch(reviewUrl + '/review/' + action, {
        method: 'POST',
        headers: { origin, authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const saved = await req('save', { draft: { ...s.draft, models: [model] } });
    await req('run', {}, saved);
    const state = () => ws.state(s.id);
    const round = await wait(s.id);
    assert.equal(round.stage, 'review');
    const invite = async (number) => (await req('invite', { number }, await state())).secret;
    const one = await invite(1),
      two = await invite(2);
    assert.notEqual(one, two);
    const draft = {
      current: 0,
      marks: Array.from({ length: 4 }, () => ({
        scores: { voice: 5, prose: 3, continuity: 4, agency: 4 },
        skipped: false,
        comment: 'Web feedback',
      })),
    };
    await check({
      one,
      two,
      invite,
      call,
      state,
      draft,
      req,
      reviewUrl,
      root,
      get,
      participantUrl,
      model,
      wait,
      ws,
    });
  });
}
test(
  'jury URLs isolate dialogue, drafts, organizer routes, revisions and revoked invitations',
  webRound(async ({ one, two, call, invite, draft, reviewUrl, state, req, root }) => {
    const shell = await (await fetch(reviewUrl + '/review')).text();
    assert.match(shell, /Submit review/);
    new Script(shell.match(/<script>([\s\S]+?)<\/script>/)[1]);
    assert.doesNotMatch(shell, /A reply for testing|Demo author|The Last Ferry/);
    for (const path of ['/api/state', '/api/models', '/api/action', '/file', '/cover', '/app.js', '/']) {
      assert.equal((await fetch(reviewUrl + path, { headers })).status, 404);
    }
    assert.equal((await call('x'.repeat(43), 'load')).status, 403);
    assert.equal((await call(one, 'load', {}, 'https://example.org')).status, 403);
    const payload = await (await call(one, 'load')).json();
    assert.equal(payload.scenes.flat().length, 4);
    assert.deepEqual(Object.keys(payload.scenes[0][0]).sort(), ['reply', 'user']);
    assert.doesNotMatch(
      JSON.stringify(payload),
      /packet|token|Demo author|entry-01|bench-main|127\.0\.0\.1|The Last Ferry/,
    );
    assert.ok(!JSON.stringify(await state()).includes(one));
    assert.equal((await call(one, 'draft', { revision: 0, draft })).status, 200);
    assert.equal((await call(one, 'draft', { revision: 0, draft })).status, 409);
    assert.equal((await call(one, 'submit', { revision: 0, draft })).status, 409);
    assert.equal((await state()).jury.sheets[0].reviewed, 4);
    assert.equal((await state()).jury.received, 0);
    assert.equal((await (await call(two, 'load')).json()).draft, undefined);
    const renewed = createLab(root, undefined, bridgeKey);
    assert.deepEqual(renewed.workspace.review(one, 'load', {}).draft, draft);
    await renewed.workspace.close();
    await req('revoke', { number: 1 }, await state());
    assert.equal((await call(one, 'load')).status, 403);
    const fresh = await invite(1);
    assert.notEqual(one, fresh);
    assert.equal((await (await call(fresh, 'load')).json()).draft, undefined);
    assert.equal((await call(one, 'submit', { revision: 1, draft })).status, 403);
  }),
);
test(
  'web votes bind to the assigned order, count once, clear preview and reach personal reports',
  webRound(async ({ one, two, call, draft, state, req, get }) => {
    const bad = structuredClone(draft);
    bad.marks[0].scores.voice = 6;
    assert.equal((await call(one, 'submit', { revision: 0, draft: bad })).status, 400);
    bad.marks[0].scores = {};
    assert.equal((await call(one, 'submit', { revision: 0, draft: bad })).status, 400);
    bad.marks[0].skipped = true;
    assert.equal((await call(one, 'draft', { revision: 0, draft: bad })).status, 200);
    await req('finish', { preview: true }, await state());
    const res = await Promise.all([
      call(one, 'submit', { revision: 1, draft: bad }),
      call(two, 'submit', { revision: 0, draft }),
    ]);
    for (const r of res) assert.deepEqual(await r.json(), { submitted: true });
    assert.deepEqual(await (await call(one, 'submit', { revision: 1, draft })).json(), { submitted: true });
    assert.deepEqual(await (await call(one, 'load')).json(), { submitted: true });
    const voted = await state();
    assert.ok(!voted.results);
    assert.equal(voted.jury.received, 2);
    assert.equal(voted.jury.ratings, 7);
    assert.equal(voted.jury.comments, 7);
    assert.equal(voted.jury.feedback[0].score, 4);
    assert.equal(voted.jury.feedback[0].comments[0].text, 'Web feedback');
    assert.equal(voted.jury.missing, 0);
    const final = await req('finish', { preview: false }, voted);
    assert.equal(final.results.table.entries[0].score, 4);
    assert.match(await (await get('/file?id=' + final.id + '&kind=report&n=0')).text(), /Web feedback/);
    assert.equal((await call(two, 'load')).status, 403);
    assert.equal((await call(one, 'submit', { revision: 0, draft })).status, 403);
  }),
);

test(
  'a configured HTTPS site can mount the review paths without exposing organizer data',
  webRound(async ({ one, root, draft }) => {
    const origin = 'https://jury.example';
    const path = '/creator-lab/review';
    for (const url of [
      'http://jury.example',
      origin + '/admin',
      origin + path + '?query',
      origin + path + '#link',
      'https://user@jury.example',
    ]) {
      assert.throws(() => createLab(root, url, bridgeKey), /HTTPS jury URL/);
    }
    const site = createLab(root, origin + path, bridgeKey);
    const local = await listen(site.jury.server);
    const post = (route, body = {}, source = origin, secret = one) =>
      fetch(local + route, {
        method: 'POST',
        headers: {
          origin: source,
          ...(secret && { authorization: 'Bearer ' + secret }),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    try {
      assert.deepEqual(site.jury.access(), { reviewUrl: origin + path, mode: 'proxy' });
      assert.equal((await fetch(local + path)).status, 200);
      assert.match(await (await fetch(local + path + '/me')).text(), /My reviews/);
      assert.equal((await fetch(local + path + '/reviews.js')).status, 200);
      for (const file of ['stage.css', 'mark.svg', 'coast.svg', 'nunito.ttf', 'OFL.txt']) {
        assert.equal((await fetch(local + path + '/' + file)).status, 200, file);
      }
      assert.equal((await fetch(local + path + '/night.svg')).status, 404);
      const { key } = await (await post(path + '/me/start')).json();
      const { reviews } = await (await post(path + '/me/reviews', {}, origin, key)).json();
      assert.equal(reviews[0].stage, 'new');
      assert.equal((await post(path + '/me/' + reviews[0].id + '/load', {}, origin, key)).status, 200);
      assert.equal((await fetch(local + path + '/api/state', { headers })).status, 404);
      assert.equal((await post(path + '/load', {}, origin, null)).status, 403);
      assert.equal((await post(path + '/load', {}, 'https://other.example')).status, 403);
      assert.equal((await post('/wrong/review/load')).status, 404);
      const payload = await (await post(path + '/load')).json();
      assert.deepEqual(Object.keys(payload).sort(), ['revision', 'scenes']);
      assert.equal(payload.scenes.flat().length, 4);
      assert.deepEqual(await (await post(path + '/draft', { revision: 0, draft })).json(), { revision: 1 });
      assert.deepEqual((await (await post('/review/load')).json()).draft, draft);
      assert.deepEqual(await (await post(path + '/submit', { revision: 1, draft })).json(), {
        submitted: true,
      });
    } finally {
      await close(site.jury.server);
      await site.workspace.close();
    }
  }),
);

test(
  'expired invitations lose access and an offline ballot closes its web review',
  webRound(async ({ one, two, invite, call, state, req, root, draft }) => {
    const dir = join(root, (await state()).id);
    const path = join(dir, 'state.json');
    assert.equal((await call(one, 'draft', { revision: 0, draft })).status, 200);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    saved.invitations[1].expires = 0;
    writeFileSync(path, JSON.stringify(saved));
    assert.equal((await call(one, 'load')).status, 410);
    assert.equal((await call(one, 'submit', { revision: 1, draft })).status, 410);
    const replacement = await invite(1);
    assert.notEqual(one, replacement);
    assert.equal((await (await call(replacement, 'load')).json()).draft, undefined);
    assert.equal((await call(two, 'draft', { revision: 0, draft })).status, 200);
    const packet = JSON.parse(readFileSync(join(dir, 'round/review/private.judge-key.json'), 'utf8'))
      .packets[1];
    const ballot = {
      format: 'mors.bench.ballot',
      version: '0.1',
      packet: packet.id,
      items: packet.items.map(({ token }) => ({ token, scores: null, comment: '' })),
    };
    await req('ballots', { ballots: [ballot] }, await state());
    assert.deepEqual(await (await call(two, 'load')).json(), { submitted: true });
    assert.deepEqual(await (await call(two, 'submit', { revision: 1, draft })).json(), { submitted: true });
    assert.equal((await state()).jury.ratings, 0);
    assert.equal((await state()).jury.received, 1);
    assert.ok(!existsSync(join(dir, 'round', packet.id + '.draft.json')));
    await assert.rejects(invite(2), /unsubmitted/);
  }),
);

const secret = () => randomBytes(32).toString('base64url');
const attachment = (name) => ({ name, data: sample(name).toString('base64') });
function intake(check) {
  return fixture(async (context) => {
    const { req, participantUrl: base, s, ws } = context;
    const { secret: form } = await req('open-intake');
    const state = () => ws.state(s.id);
    const post = (route, key, body = {}, origin = base) =>
      fetch(base + '/api/' + route, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          ...(key && { authorization: 'Bearer ' + key }),
        },
        body: JSON.stringify(body),
      });
    const data = {
      title: 'Starboard',
      author: 'Private person',
      key: secret(),
      card: attachment('key.json'),
      preset: attachment('keeper.mors.json'),
      lorebooks: [{ ...attachment('harbor.mors.json'), binding: 'harbor', kind: 'character' }],
    };
    await check({ ...context, form, state, post, data });
  });
}
test(
  'participant links expose only one form and accept validated files, never references or run settings',
  intake(async ({ participantUrl: base, post, form, data, state, root, s, req, ws }) => {
    for (const path of ['/api/state', '/api/action', '/file', '/review', '/app.js', '/cover'])
      assert.equal((await fetch(base + path, { headers })).status, 404);
    const page = await (await fetch(base + '/submit')).text();
    assert.match(page, /Submit your entry/);
    assert.doesNotMatch(page, /The Last Ferry|Demo author|bench-main/);
    new Script(await (await fetch(base + '/participant.js')).text());
    assert.equal((await post('contest', form, {}, 'https://elsewhere.example')).status, 403);
    assert.equal((await post('contest', null)).status, 403);
    assert.deepEqual(await (await post('contest', form)).json(), { contest: s.draft.title });
    assert.equal((await post('status', form)).status, 403);
    const files = join(root, s.id, 'files'),
      before = readdirSync(files).sort();
    for (const override of [
      { card: 'ref' },
      { id: 'entry-01' },
      { models: [] },
      { author: ' ' },
      { title: ' ' },
      { key: 'short' },
      { card: { ...data.card, name: '../card.json' } },
      { preset: data.card },
      { lorebooks: [...data.lorebooks, ...data.lorebooks] },
      { card: { name: 'broken.png', data: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') } },
      { preset: { name: 'broken.json', data: Buffer.from('{"format":"mors.preset"}').toString('base64') } },
      { card: undefined, preset: undefined, lorebooks: [] },
    ]) {
      const res = await post('submit', form, { ...data, ...override });
      assert.equal(res.status, 400, await res.text());
    }
    assert.deepEqual(readdirSync(files).sort(), before);
    assert.equal((await state()).submissions.length, 0);
    assert.equal((await post('submit', form, data)).status, 200);
    assert.equal((await post('submit', form, data)).status, 200);
    const next = await state();
    assert.equal(next.submissions.length, 1);
    assert.equal(next.draft.entries.length, s.draft.entries.length + 1);
    assert.ok(!JSON.stringify(next).includes(form) && !JSON.stringify(next).includes(data.key));
    assert.ok(!readFileSync(join(root, s.id, 'state.json'), 'utf8').includes(data.key));
    const result = await (await post('status', data.key)).json();
    assert.equal(result.files.length, 3);
    assert.equal(result.title, data.title);
    assert.doesNotMatch(JSON.stringify(result), /Demo author|Private person|entry-|127\.0\.0\.1/);
    assert.equal((await post('report', data.key)).status, 409);
    assert.equal((await post('contest', data.key)).status, 410);
    assert.equal((await post('status', data.key, { id: 'entry-01' })).status, 400);
    const after = await req('close-intake', {}, next);
    assert.equal((await post('submit', form, { ...data, key: secret() })).status, 410);
    assert.equal((await post('status', data.key)).status, 200);
    const other = await req('open-intake', {}, after);
    assert.notEqual(other.secret, form);
    assert.equal((await post('contest', form)).status, 410);
    const copy = await req('copy', { title: 'Another contest' }, await state());
    assert.equal(copy.submissions.length, 0);
    assert.equal(copy.accepting, false);
    const resumed = createLab(root, undefined, bridgeKey);
    assert.equal(resumed.workspace.entryStatus(data.key).title, data.title);
    assert.deepEqual(resumed.workspace.submissionForm(other.secret), { contest: s.draft.title });
    await resumed.workspace.close();
  }),
);
test(
  'submission validation accepts PNG card metadata and standalone lorebooks without a configured model',
  intake(async ({ post, form, state, data, req, captures }) => {
    const chunk = Buffer.from('tEXtchara\0' + attachment('key.json').data);
    const size = Buffer.alloc(4),
      crc = Buffer.alloc(4);
    size.writeUInt32BE(chunk.length - 4);
    crc.writeUInt32BE(crc32(chunk));
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), size, chunk, crc]);
    const { draft } = await state();
    await req('save', { draft: { ...draft, shared: {}, checks: undefined, entries: [] } }, await state());
    for (const entry of [
      { card: { name: 'keeper.png', data: png.toString('base64') } },
      { lorebooks: data.lorebooks },
      { preset: data.preset },
    ]) {
      const key = secret();
      const res = await post('submit', form, { key, title: 'Solo', ...entry });
      assert.equal(res.status, 200, await res.text());
      assert.equal((await (await post('status', key)).json()).files.length, 1);
    }
    assert.equal((await state()).draft.entries.length, 3);
    assert.equal(captures().length, 0);
  }),
);
test(
  'a replaced or removed receipt cannot follow another entry with the same ID',
  intake(async ({ post, form, state, data, req }) => {
    assert.equal((await post('submit', form, data)).status, 200);
    const next = await state(),
      draft = structuredClone(next.draft),
      entry = draft.entries.at(-1);
    const original = entry.id;
    entry.title = 'Different entry';
    await assert.rejects(req('save', { draft }, next), /locked/);
    const replacement = await req('reset-receipt', { entry: original }, next);
    assert.equal((await post('status', data.key)).status, 403);
    assert.equal((await post('status', replacement.secret)).status, 200);
    draft.entries.pop();
    const removed = await req('save', { draft }, await state());
    assert.equal(removed.submissions.length, 0);
    draft.entries.push(entry);
    await req('save', { draft }, removed);
    assert.equal((await post('status', replacement.secret)).status, 403);
  }),
);
test(
  'two participants get only their own final report across reordering, preview, jury and restart',
  intake(async ({ post, form, state, data, req, s, model, wait, root }) => {
    const second = { key: secret(), title: 'Portside', author: 'Other person', preset: data.preset };
    for (const entry of [data, second]) assert.equal((await post('submit', form, entry)).status, 200);
    const d = await state();
    const draft = { ...d.draft, entries: d.draft.entries.slice(-2).reverse(), models: [model], judges: 1 };
    const saved = await req('save', { draft }, d);
    await req('run', {}, saved);
    assert.equal((await post('submit', form, { ...second, key: secret() })).status, 410);
    const ready = await wait(s.id);
    assert.equal(ready.stage, 'review', ready.progress.error);
    assert.equal(ready.accepting, false);
    const { secret: invite } = await req('invite', { number: 1 }, ready);
    assert.equal((await post('status', invite)).status, 403);
    assert.equal((await (await post('status', second.key)).json()).stage, 'review');
    const packet = JSON.parse(readFileSync(join(root, s.id, 'round/review/private.judge-key.json'), 'utf8'))
      .packets[0];
    const portside = new Set(
      packet.items
        .map((i) => i.line)
        .sort((a, b) => a - b)
        .slice(0, 2),
    );
    const ballot = {
      format: 'mors.bench.ballot',
      version: '0.1',
      packet: packet.id,
      items: packet.items.map(({ token, line }) => ({
        token,
        scores: { voice: 5, agency: 4, continuity: 3, prose: 4 },
        comment: portside.has(line) ? 'Portside note' : 'Starboard note',
      })),
    };
    const voted = await req('ballots', { ballots: [ballot] }, await state());
    const preview = await req('finish', { preview: true }, voted);
    assert.equal((await post('report', second.key)).status, 409);
    const { key: profile } = await (await post('me/start', second.key)).json();
    const getDashboard = async () => (await (await post('me/entries', profile)).json()).entries;
    const [savedItem] = await getDashboard();
    assert.equal(savedItem.stage, 'review');
    assert.equal((await post('me/report', profile, { id: savedItem.id })).status, 409);
    const final = await req('finish', { preview: false }, preview);
    assert.equal(final.stage, 'final');
    const restarted = createLab(root, undefined, bridgeKey);
    assert.equal((await getDashboard())[0].stage, 'final');
    const personal = await post('me/report', profile, { id: savedItem.id });
    assert.equal(personal.status, 200);
    assert.equal(personal.headers.get('cache-control'), 'no-store');
    assert.match(personal.headers.get('content-disposition'), /attachment/);
    const reportText = await personal.text();
    assert.equal(reportText, restarted.workspace.dashboardReport(profile, savedItem.id).data.toString());
    assert.equal(reportText, await (await post('report', second.key)).text());
    assert.ok(!reportText.includes(profile));
    assert.equal((await post('me/report', profile, { id: savedItem.id, n: 1 })).status, 400);
    assert.equal((await post('me/report', profile, { id: s.id })).status, 404);
    for (const [a, b] of [
      [data, second],
      [second, data],
    ]) {
      assert.equal((await (await post('status', a.key)).json()).stage, 'final');
      const report = await post('report', a.key);
      assert.equal(report.status, 200);
      assert.match(report.headers.get('content-disposition'), /attachment/);
      const html = await report.text();
      assert.match(html, new RegExp(a.title + ' note'));
      assert.ok(html.includes(a.author));
      for (const hidden of [b.title, b.author, b.key, a.key])
        assert.ok(!html.includes(hidden), 'Other participant data or private link leaked');
      assert.equal(restarted.workspace.entryReport(a.key).data.toString(), html);
      assert.equal((await post('report', a.key, { n: 1 })).status, 400);
    }
    assert.equal((await post('report', form)).status, 403);
    await restarted.workspace.close();
  }),
);

const pageSettings = {
  visible: true,
  showCover: false,
  description: 'An island crossing.',
  rules: 'One entry per creator.\nWrite in English.',
};
test('submission times use an inclusive start and exclusive deadline', () => {
  const window = { opens: 1000, closes: 2000 };
  assert.equal(intakePhase(true, window, 999), 'upcoming');
  assert.equal(intakePhase(true, window, 1000), 'open');
  assert.equal(intakePhase(true, window, 1999), 'open');
  assert.equal(intakePhase(true, window, 2000), 'closed');
  assert.equal(intakePhase(false, window, 1500), 'closed');
  assert.equal(intakePhase(true, undefined, 9000), 'open');
});
test(
  'contest pages use a stable separate link, explicitly shared art and a strict public field list',
  fixture(async ({ req, s, participantUrl, root }) => {
    assert.equal(s.page, undefined);
    const page = (settings, st = s) =>
      req('save-page', { intakeEnabled: false, page: { ...pageSettings, ...settings } }, st);
    for (const settings of [
      { description: ' ' },
      { rules: '' },
      { opens: 3, closes: 2 },
      { closes: 9, results: 1 },
      { results: 'tomorrow' },
      { listed: 'yes' },
      { handle: s.id },
      { showCover: true },
    ]) {
      await assert.rejects(page(settings));
    }
    const image = Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(32), Buffer.from('ffd9', 'hex')]);
    const cover = { data: image.toString('base64'), x: 15, y: 22, zoom: 133 };
    const first = await page({}, await req('cover', cover));
    const handle = first.page.handle;
    assert.notEqual(s.id, handle);
    const url = participantUrl + '/contest/' + handle;
    const info = async () => await (await fetch(url + '/info')).json();
    assert.deepEqual(await info(), {
      title: s.draft.title,
      description: pageSettings.description,
      rules: pageSettings.rules,
      phase: 'closed',
    });
    assert.equal((await fetch(url + '/cover')).status, 404);
    assert.equal((await fetch(participantUrl + '/contest/' + s.id + '/info')).status, 404);
    const shared = await page({ showCover: true }, first);
    const details = await info();
    assert.equal(details.cover.zoom, 133);
    const catalog = async () => (await (await fetch(participantUrl + '/api/contests')).json()).contests;
    assert.deepEqual((await catalog())[0].cover, details.cover);
    assert.equal(details.cover.file, undefined);
    assert.deepEqual(
      Buffer.from(await (await fetch(url + '/cover?v=' + details.cover.revision)).arrayBuffer()),
      image,
    );
    const replaced = await req('cover', cover, shared);
    assert.equal(replaced.page.showCover, false);
    assert.equal((await catalog())[0].cover, undefined);
    assert.equal((await fetch(url + '/cover')).status, 404);
    const hidden = await page({ visible: false }, replaced);
    assert.deepEqual(await catalog(), []);
    assert.equal((await fetch(url + '/info')).status, 404);
    const back = await page({ description: 'A new crossing.' }, hidden);
    assert.equal(back.page.handle, handle);
    const copy = await req('copy', { title: 'Copy' }, back);
    assert.equal(copy.page, undefined);
    const restored = createLab(root, undefined, bridgeKey);
    assert.equal(restored.workspace.publicContest(handle).description, 'A new crossing.');
    await restored.workspace.close();
  }),
);
test(
  'public and direct forms enforce the same schedule and expose no participant or jury credentials',
  intake(async ({ participantUrl: base, req, state, form, post, data }) => {
    const now = Date.now();
    const configure = async (settings, enabled = true) =>
      req('save-page', { page: { ...pageSettings, ...settings }, intakeEnabled: enabled }, await state());
    const scheduled = await configure({ opens: now + 60000, closes: now + 120000 });
    const url = base + '/contest/' + scheduled.page.handle;
    const info = async () => await (await fetch(url + '/info')).json();
    const call = (action, body = {}, origin = base) =>
      fetch(url + '/api/' + action, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    assert.equal((await info()).phase, 'upcoming');
    assert.equal((await post('submit', form, data)).status, 409);
    assert.equal((await call('submit', data)).status, 409);
    await configure({ opens: now - 60000, closes: now + 60000 });
    assert.equal((await info()).phase, 'open');
    assert.equal((await call('contest', {}, 'https://elsewhere.example')).status, 403);
    assert.equal((await call('status')).status, 404);
    assert.equal((await call('report')).status, 404);
    assert.equal((await call('submit', data)).status, 200);
    assert.equal((await state()).submissions.length, 1);
    assert.equal((await post('status', data.key)).status, 200);
    const publicData = JSON.stringify(await info());
    for (const secret of [data.key, form, data.title, data.author, 'lorebooks', 'key.json'])
      assert.ok(!publicData.includes(secret));
    await configure({ closes: now - 1 });
    assert.equal((await info()).phase, 'closed');
    assert.equal((await post('contest', form)).status, 410);
    assert.equal((await call('submit', { ...data, key: secret() })).status, 410);
    await configure({ visible: false });
    assert.equal((await call('submit', { ...data, key: secret() })).status, 404);
    assert.equal((await post('contest', form)).status, 200);
    await configure({}, false);
    assert.equal((await post('contest', form)).status, 410);
    assert.equal((await call('submit', data)).status, 410);
  }),
);
test(
  'preview scores remain private, then the final page preserves all ties and drops private data',
  fixture(async ({ ws, s, req, participantUrl, wait, model }) => {
    const saved = await req('save', { draft: { ...s.draft, judges: 1, models: [model] } });
    const page = await req(
      'save-page',
      { intakeEnabled: true, page: { ...pageSettings, results: 1 } },
      saved,
    );
    const url = participantUrl + '/contest/' + page.page.handle;
    const info = async () => await (await fetch(url + '/info')).json();
    assert.equal((await info()).phase, 'open');
    await req('run', {}, page);
    const ready = await wait(s.id);
    const { secret: key } = await req('invite', { number: 1 }, ready);
    ws.review(key, 'submit', {
      revision: 0,
      draft: {
        current: 0,
        marks: Array.from({ length: 4 }, () => ({
          scores: { voice: 5, agency: 4, continuity: 3, prose: 4 },
          skipped: false,
          comment: 'Private feedback',
        })),
      },
    });
    const preview = await req('finish', { preview: true }, await ws.state(s.id));
    const during = await info();
    assert.equal(during.phase, 'review');
    const catalog = async () => (await (await fetch(participantUrl + '/api/contests')).json()).contests;
    const [review] = await catalog();
    assert.equal(review.phase, 'review');
    assert.equal(review.category, 'active');
    assert.equal(review.standings, undefined);
    assert.ok(!during.standings);
    assert.ok(!JSON.stringify(during).includes(s.draft.entries[0].title));
    const final = await req('finish', { preview: false }, preview);
    const result = await info();
    assert.equal(result.phase, 'final');
    const [finished] = await catalog();
    assert.ok(Number.isInteger(finished.finalizedAt) && finished.finalizedAt <= Date.now());
    assert.deepEqual(finished, {
      ...review,
      category: 'completed',
      phase: 'final',
      finalizedAt: finished.finalizedAt,
    });
    assert.equal(finished.standings, undefined);
    assert.deepEqual(
      result.standings,
      s.draft.entries.map((e) => ({
        title: e.title,
        rank: 1,
        score: 4,
        voice: 5,
        agency: 4,
        continuity: 3,
        prose: 4,
      })),
    );
    for (const secret of [
      key,
      'Private feedback',
      'Demo author',
      s.id,
      s.draft.entries[0].id,
      'packet',
      '127.0.0.1',
    ])
      assert.ok(!JSON.stringify(result).includes(secret));
    const updated = await req(
      'save-page',
      { page: { ...pageSettings, description: 'Updated text.' } },
      final,
    );
    assert.deepEqual(updated.results, final.results);
    assert.deepEqual((await info()).standings, result.standings);
  }),
);

test(
  'the participant home lists only discoverable pages with public fields and stable links',
  fixture(async ({ req, s, root, participantUrl: base, url, reviewUrl }) => {
    const catalog = async () => {
      const response = await fetch(base + '/api/contests');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return (await response.json()).contests;
    };
    for (const path of ['/', '/contests/', '/contests']) {
      const response = await fetch(base + path);
      assert.equal(response.url, base + '/contests');
      assert.match(await response.text(), /Creator contests/);
    }
    for (const asset of [
      '/public-ui.js',
      '/contests.js',
      '/contests.css',
      '/stage.css',
      '/mark.svg',
      '/coast.svg',
      '/nunito.ttf',
      '/regatta.svg',
      '/night.svg',
      '/dawn.svg',
    ]) {
      const res = await fetch(base + asset);
      assert.ok(res.ok);
      if (asset.endsWith('.js')) new Script(await res.text());
    }
    for (const origin of [url, reviewUrl]) assert.ok(!(await fetch(origin + '/api/contests')).ok);
    assert.equal((await fetch(base + '/api/contests', { method: 'POST' })).status, 404);
    assert.deepEqual(await catalog(), []);
    const configure = (state, settings) =>
      req('save-page', { page: { ...pageSettings, ...settings }, intakeEnabled: true }, state);
    const listed = await configure(s, { description: '  First line.\n\nSecond line. ', listed: true });
    const other = await req('create', { title: 'Secret title' });
    const unlisted = await configure(other, { listed: false });
    const direct = base + '/contest/' + unlisted.page.handle + '/info';
    assert.equal((await (await fetch(direct)).json()).title, 'Secret title');
    const expected = [
      {
        title: s.draft.title,
        handle: listed.page.handle,
        excerpt: 'First line. Second line.',
        category: 'active',
        phase: 'open',
      },
    ];
    assert.deepEqual(await catalog(), expected);
    const copy = await req('copy', { title: 'Unpublished copy' }, listed);
    assert.ok(!copy.page);
    assert.deepEqual(await catalog(), expected);
    const restored = createLab(root, undefined, bridgeKey);
    assert.deepEqual(JSON.parse(JSON.stringify(restored.workspace.publicContests())), expected);
    await restored.workspace.close();
    const shown = await configure(unlisted, { listed: true });
    assert.equal((await catalog()).length, 2);
    assert.equal(shown.page.handle, unlisted.page.handle);
    const directOnly = await configure(shown, { listed: false });
    assert.deepEqual(await catalog(), expected);
    assert.equal((await fetch(direct)).status, 200);
    await configure(directOnly, { visible: false, listed: true });
    assert.equal((await fetch(direct)).status, 404);
    assert.deepEqual(await catalog(), expected);
  }),
);
test(
  'catalog prioritizes open entries by deadline, orders upcoming openings and never treats estimates as final',
  fixture(async ({ ws, req }) => {
    async function add(title, dates, enabled = true) {
      const state = await req('create', { title });
      return req('save-page', { intakeEnabled: enabled, page: { ...pageSettings, ...dates } }, state);
    }
    await add('Future', { opens: 8000 });
    await add('First', { opens: 1000, closes: 3000 });
    await add('Later', { closes: 4000 });
    await add('Rolling', { description: '😀'.repeat(350) });
    await add('Manual', { opens: 6000 }, false);
    await add('Past', { closes: 700, results: 900 });
    const at = (now) => ws.publicContests(now).map(({ title, phase, category }) => [title, phase, category]);
    assert.deepEqual(at(1000), [
      ['First', 'open', 'active'],
      ['Later', 'open', 'active'],
      ['Rolling', 'open', 'active'],
      ['Past', 'closed', 'active'],
      ['Manual', 'closed', 'upcoming'],
      ['Future', 'upcoming', 'upcoming'],
    ]);
    assert.equal(Array.from(ws.publicContests(1000)[2].excerpt).length, 300);
    assert.deepEqual(
      at(999).find(([name]) => name === 'First'),
      ['First', 'upcoming', 'upcoming'],
    );
    assert.deepEqual(
      at(3000).find(([name]) => name === 'First'),
      ['First', 'closed', 'active'],
    );
    assert.deepEqual(
      at(8000).find(([name]) => name === 'Future'),
      ['Future', 'open', 'active'],
    );
    assert.deepEqual(
      at(8000).find(([name]) => name === 'Manual'),
      ['Manual', 'closed', 'active'],
    );
  }),
);

test(
  'My entries requires a receipt and keeps profiles, submission forms and public pages separate',
  intake(async ({ participantUrl: base, url, reviewUrl, post, form, data, req, state, s, root }) => {
    const shell = await (await fetch(base + '/me')).text();
    assert.match(shell, /My entries/);
    assert.doesNotMatch(shell, /Starboard|Private person|Last Ferry/);
    for (const asset of ['/private-ui.js', '/dashboard.js', '/dashboard.css']) {
      const res = await fetch(base + asset);
      assert.ok(res.ok);
      if (asset.endsWith('.js')) new Script(await res.text());
    }
    for (const origin of [url, reviewUrl]) assert.ok(!(await fetch(origin + '/me')).ok);
    for (const route of ['me/start', 'me/add', 'me/entries', 'me/contains', 'me/remove', 'me/report']) {
      assert.equal((await post(route, null)).status, 403);
      assert.equal((await fetch(base + '/api/' + route)).status, 404);
      assert.equal((await post(route, secret(), {}, 'https://elsewhere.example')).status, 403);
      assert.equal((await post(route, secret(), { author: data.author })).status, 400);
    }
    assert.equal((await post('me/start', form)).status, 403);
    assert.equal((await post('submit', form, data)).status, 200);
    const second = { ...data, title: 'By the same name', key: secret() };
    assert.equal((await post('submit', form, second)).status, 200);
    const { key } = await (await post('me/start', data.key)).json();
    const other = await (await post('me/start', second.key)).json();
    assert.ok(key && other.key && key !== other.key);
    const list = async (token) => (await (await post('me/entries', token)).json()).entries;
    const [mine] = await list(key);
    assert.deepEqual(mine, { id: mine.id, ...(await (await post('status', data.key)).json()) });
    assert.equal((await list(key)).length, 1);
    assert.equal((await list(other.key))[0].title, second.title);
    assert.equal((await post('status', key)).status, 403);
    assert.equal((await post('me/entries', data.key)).status, 403);
    assert.equal((await post('me/report', key, { id: mine.id })).status, 409);
    assert.equal((await post('me/report', other.key, { id: mine.id })).status, 404);
    assert.equal((await post('me/remove', other.key, { id: mine.id })).status, 404);
    assert.equal((await post('me/add', key, { receipt: form })).status, 403);
    assert.equal((await post('me/add', key, { receipt: second.key, extra: true })).status, 400);
    assert.deepEqual(await (await post('me/add', key, { receipt: data.key })).json(), { added: false });
    assert.deepEqual(await (await post('me/contains', key, { receipt: second.key })).json(), {
      saved: false,
    });
    const newRound = await req('create', { title: 'Another contest', sample: true });
    const listed = await req('save-page', { page: pageSettings, intakeEnabled: true }, newRound);
    const intakeKey = (await req('open-intake', {}, listed)).secret;
    const next = { ...data, key: secret(), title: 'Across the strait' };
    assert.equal((await post('submit', intakeKey, next)).status, 200);
    assert.deepEqual(await (await post('me/add', key, { receipt: next.key })).json(), { added: true });
    const both = await list(key);
    assert.deepEqual(
      both.map((e) => e.contest),
      [s.draft.title, newRound.draft.title],
    );
    assert.equal(both[1].page, listed.page.handle);
    assert.equal(both[0].page, undefined);
    assert.equal((await list(other.key)).length, 1);
    const path = join(root, 'participants');
    const persisted = readdirSync(path)
      .map((file) => readFileSync(join(path, file), 'utf8'))
      .join('');
    for (const hidden of [data.key, key, other.key, data.author, s.id, second.title, next.key]) {
      assert.ok(!JSON.stringify(both).includes(hidden));
    }
    for (const hidden of [data.key, key, other.key, data.author, s.draft.title, second.title, next.key]) {
      assert.ok(!persisted.includes(hidden));
    }
    assert.ok(!JSON.stringify(await state()).includes(key));
    const resumed = createLab(root, undefined, bridgeKey);
    assert.deepEqual(resumed.workspace.dashboardEntries(key).entries, both);
    await resumed.workspace.close();
    assert.equal((await post('me/remove', key, { id: mine.id })).status, 200);
    assert.deepEqual(await list(key), [both[1]]);
    assert.equal((await post('status', data.key)).status, 200);
    assert.equal((await state()).submissions.length, 2);
  }),
);
test(
  'dashboard access follows receipt revocation, replacement and entry removal without stale metadata',
  intake(async ({ post, form, data, req, state }) => {
    await post('submit', form, data);
    const { key } = await (await post('me/start', data.key)).json();
    const list = async () => (await (await post('me/entries', key)).json()).entries;
    const [entry] = await list();
    const snapshot = await state();
    const { secret: replacement } = await req(
      'reset-receipt',
      { entry: snapshot.submissions[0].entry },
      snapshot,
    );
    assert.deepEqual(await list(), [{ id: entry.id, unavailable: true }]);
    assert.equal((await post('me/report', key, { id: entry.id })).status, 403);
    assert.equal((await post('me/add', key, { receipt: data.key })).status, 403);
    // Even a new submission made with an old receipt must not inherit the previous membership.
    assert.equal((await post('submit', form, { ...data, title: 'New submission' })).status, 200);
    assert.deepEqual(await list(), [{ id: entry.id, unavailable: true }]);
    assert.equal((await post('me/add', key, { receipt: replacement })).status, 200);
    assert.deepEqual(await list(), [entry]);
    const fresh = await state();
    fresh.draft.entries = fresh.draft.entries.filter((item) => item.id !== snapshot.submissions[0].entry);
    await req('save', { draft: fresh.draft }, fresh);
    assert.deepEqual(await list(), [{ id: entry.id, unavailable: true }]);
    assert.equal((await post('me/report', key, { id: entry.id })).status, 403);
  }),
);

test(
  'My reviews combines explicit invitations across contests without publishing credentials or dialogue',
  webRound(async ({ one, two, call, root, state, req, reviewUrl, participantUrl, model, wait, ws }) => {
    const home = await fetch(reviewUrl + '/review/me');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.match(home.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await home.text();
    assert.match(html, /My reviews/);
    assert.doesNotMatch(html, /The Last Ferry|A reply for testing|Demo author/);
    for (const src of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const asset = await fetch(new URL(src[1], home.url));
      assert.equal(asset.status, 200, src[1]);
      if (src[1].endsWith('.js')) new Script(await asset.text());
    }
    for (const path of [
      '/review/me/reviews',
      '/review/app.js',
      '/review/participant.js',
      '/review/me/entries',
      '/review/me/report',
      '/review/me?key=1',
      '/api/state',
    ]) {
      assert.equal((await fetch(reviewUrl + path)).status, 404);
    }
    assert.equal((await fetch(participantUrl + '/review/me')).status, 404);
    assert.equal((await call(one, 'me/start', {}, participantUrl)).status, 403);
    assert.equal((await call(one, 'me/start', { extra: true })).status, 400);
    assert.equal((await call(one, 'me/reviews')).status, 403);
    assert.equal((await call(one, 'me/start', { a: 'x'.repeat(1024) })).status, 413);
    const { key } = await (await call(one, 'me/start')).json();
    const other = (await (await call(two, 'me/start')).json()).key;
    assert.notEqual(key, other);
    assert.notEqual(key, one);
    assert.equal((await call(key, 'load')).status, 403);
    assert.equal((await call(key, 'me/add', { invitation: other })).status, 403);
    assert.deepEqual(await (await call(key, 'me/add', { invitation: one })).json(), { added: false });
    const second = await req('create', { title: 'Second contest', sample: true }, await state());
    const saved = await req('save', { draft: { ...second.draft, models: [model] } }, second);
    await req('run', {}, saved);
    const invite = await req('invite', { number: 1 }, await wait(saved.id));
    assert.deepEqual(await (await call(key, 'me/add', { invitation: invite.secret })).json(), {
      added: true,
    });
    const { reviews } = await (await call(key, 'me/reviews')).json();
    assert.deepEqual(
      reviews.map((item) => item.title),
      ['The Last Ferry', 'Second contest'],
    );
    assert.equal(reviews[0].stage, 'new');
    assert.equal(reviews[0].total, 4);
    assert.deepEqual(Object.keys(reviews[0]).sort(), [
      'expires',
      'id',
      'reviewed',
      'skipped',
      'stage',
      'title',
      'total',
    ]);
    const route = 'me/' + reviews[0].id + '/';
    for (const action of ['load', 'draft', 'submit']) {
      assert.equal((await call(other, route + action)).status, 403);
      assert.equal((await call(one, route + action)).status, 403);
    }
    assert.equal((await call(other, 'me/remove', { id: reviews[0].id })).status, 404);
    assert.equal((await (await call(other, 'me/reviews')).json()).reviews.length, 1);
    const stored = readdirSync(join(root, 'reviewers'))
      .map((file) => file + readFileSync(join(root, 'reviewers', file), 'utf8'))
      .join('');
    for (const token of [one, two, invite.secret, key, other]) {
      assert.ok(!stored.includes(token));
      assert.ok(!JSON.stringify(reviews).includes(token));
    }
    assert.doesNotMatch(stored, /The Last Ferry|Second contest|A reply for testing/);
    assert.doesNotMatch(
      JSON.stringify(reviews),
      /entry-01|Demo author|bench-main|127\.0\.0\.1|packet|A reply for testing/,
    );
    assert.ok(!JSON.stringify(await ws.state(saved.id)).includes(key));
    const reopened = createLab(root, undefined, bridgeKey);
    assert.deepEqual(reopened.workspace.myReviews(key), { reviews });
    await reopened.workspace.close();
  }),
);
test(
  'saved sheets share live draft revisions, distinguish skips and lock on submission and finalization',
  webRound(async ({ one, two, call, state, draft, req, root }) => {
    const { key } = await (await call(one, 'me/start')).json();
    const second = (await (await call(two, 'me/start')).json()).key;
    const listed = async (token = key) => (await (await call(token, 'me/reviews')).json()).reviews[0];
    const { id } = await listed();
    const route = 'me/' + id + '/';
    const partial = structuredClone(draft);
    partial.current = 2;
    partial.marks[1].skipped = true;
    partial.marks[2].scores = { voice: 3 };
    partial.marks[3].scores = {};
    assert.deepEqual(await (await call(key, route + 'draft', { revision: 0, draft: partial })).json(), {
      revision: 1,
    });
    const row = await listed();
    assert.equal(row.stage, 'progress');
    assert.equal(row.reviewed, 2);
    assert.equal(row.skipped, 1);
    assert.doesNotMatch(JSON.stringify(row), /comment|scores|Web feedback|marks|current|draft/);
    assert.equal((await listed(second)).stage, 'new');
    const original = await (await call(one, 'load')).json();
    assert.deepEqual(original.draft, partial);
    assert.deepEqual(await (await call(key, route + 'load')).json(), original);
    assert.equal((await call(key, route + 'submit', { revision: 1, draft: partial })).status, 400);
    assert.equal((await call(one, 'draft', { revision: 1, draft })).status, 200);
    assert.equal((await listed()).stage, 'ready');
    assert.equal((await call(key, route + 'submit', { revision: 1, draft })).status, 409);
    assert.equal((await state()).jury.received, 0);
    assert.equal(
      (await call(second, 'me/' + (await listed(second)).id + '/draft', { revision: 0, draft: partial }))
        .status,
      200,
    );
    assert.deepEqual(await (await call(key, route + 'submit', { revision: 2, draft })).json(), {
      submitted: true,
    });
    assert.deepEqual(await (await call(key, route + 'load')).json(), { submitted: true });
    assert.equal((await state()).jury.received, 1);
    const submitted = await listed();
    assert.deepEqual(submitted, {
      id,
      stage: 'submitted',
      title: row.title,
      total: 4,
      reviewed: 4,
      skipped: 0,
    });
    await req('finish', { preview: true }, await state());
    assert.equal((await listed(second)).stage, 'progress');
    const finished = structuredClone(draft);
    finished.marks[1].skipped = true;
    assert.equal((await call(two, 'submit', { revision: 1, draft: finished })).status, 200);
    const closed = await req('finish', { preview: false }, await state());
    assert.ok(!JSON.stringify(closed).includes('closedReviews'));
    assert.equal((await call(key, route + 'load')).status, 410);
    assert.equal((await call(one, 'me/start')).status, 403);
    assert.deepEqual(await listed(), submitted);
    assert.equal((await listed(second)).stage, 'submitted');
    assert.equal((await listed(second)).reviewed, 4);
    assert.equal((await listed(second)).skipped, 1);
    const reopened = createLab(root, undefined, bridgeKey);
    assert.deepEqual(reopened.workspace.myReviews(key), { reviews: [submitted] });
    await reopened.workspace.close();
  }),
);
test(
  'a removed, expired or revoked saved invitation cannot follow a replacement or access an offline vote',
  webRound(async ({ one, two, call, draft, root, state, req, invite }) => {
    const { key } = await (await call(one, 'me/start')).json();
    const listed = async () => (await (await call(key, 'me/reviews')).json()).reviews;
    const save = async (invitation) => call(key, 'me/add', { invitation });
    const { id } = (await listed())[0];
    await call(one, 'draft', { revision: 0, draft });
    assert.equal((await call(key, 'me/remove', { id })).status, 200);
    assert.deepEqual(await listed(), []);
    assert.equal((await call(key, 'me/' + id + '/load')).status, 403);
    assert.deepEqual((await (await call(one, 'load')).json()).draft, draft);
    await save(one);
    const old = (await listed())[0];
    assert.notEqual(old.id, id);
    await req('revoke', { number: 1 }, await state());
    const fresh = await invite(1);
    assert.deepEqual(await listed(), [{ id: old.id, stage: 'unavailable' }]);
    assert.equal((await call(key, 'me/' + old.id + '/submit', { revision: 0, draft })).status, 410);
    assert.equal((await save(one)).status, 403);
    await save(fresh);
    const current = (await listed())[0];
    assert.notEqual(current.id, old.id);
    assert.equal(current.stage, 'new');
    assert.equal((await listed()).length, 1);
    assert.equal((await call(key, 'me/' + old.id + '/load')).status, 403);
    const dir = join(root, (await state()).id);
    const path = join(dir, 'state.json');
    const s = JSON.parse(readFileSync(path, 'utf8'));
    s.invitations[1].expires = 0;
    writeFileSync(path, JSON.stringify(s));
    assert.deepEqual(await listed(), [{ id: current.id, stage: 'expired' }]);
    assert.equal((await call(key, 'me/' + current.id + '/load')).status, 410);
    assert.equal((await save(fresh)).status, 410);
    await save(two);
    const packet = JSON.parse(readFileSync(join(dir, 'round/review/private.judge-key.json'), 'utf8'))
      .packets[1];
    const ballot = {
      format: 'mors.bench.ballot',
      version: '0.1',
      packet: packet.id,
      items: packet.items.map(({ token }) => ({ token, scores: null, comment: '' })),
    };
    await req('ballots', { ballots: [ballot] }, await state());
    const imported = (await listed())[1];
    assert.equal(imported.stage, 'submitted');
    assert.equal(imported.skipped, 4);
    assert.deepEqual(await (await call(key, 'me/' + imported.id + '/load')).json(), { submitted: true });
  }),
);

function signedRequest(key, actor, value, stamp = String(Date.now()), editor = false) {
  const nonce = secret();
  const body = JSON.stringify(value);
  const signature = createHmac('sha256', key)
    .update([editor ? 'creator-lab-editor-v1' : 'creator-lab-v1', actor, stamp, nonce, body].join('\n'))
    .digest('base64url');
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-lab-time': stamp,
      'x-lab-account': actor,
      'x-lab-nonce': nonce,
      'x-lab-signature': signature,
      ...(editor && { 'x-lab-scope': 'contest-editor' }),
    },
    body,
  };
}
test(
  'profile requests require the local site backend and stay bound to the verified account',
  fixture(async ({ participantUrl, bridgeKey, reviewUrl, url }) => {
    const endpoint = participantUrl + '/api/profile';
    const actor = secret(),
      view = { action: 'view' };
    const call = (options) => fetch(endpoint, options);
    for (const origin of [reviewUrl, url])
      assert.notEqual((await fetch(origin + '/api/profile')).status, 200);
    const shell = await (await fetch(participantUrl + '/profile')).text();
    assert.match(shell, /href="\/me"/);
    assert.ok(shell.includes('href="' + reviewUrl + '/review/me"'));
    assert.ok(!shell.includes(bridgeKey));
    const valid = signedRequest(bridgeKey, actor, view);
    for (const options of [
      signedRequest(secret(), actor, view),
      signedRequest(bridgeKey, actor, view, String(Date.now() - 60000)),
      { ...valid, body: '{"action":"remove"}' },
      { ...valid, headers: { ...valid.headers, origin: participantUrl } },
      { ...valid, headers: { ...valid.headers, 'x-lab-account': secret() } },
      { ...valid, headers: { ...valid.headers, cookie: 'authenticated=true' } },
    ])
      assert.equal((await call(options)).status, 403);
    assert.deepEqual(await (await call(valid)).json(), { entries: [], reviews: [] });
    assert.equal((await call(valid)).status, 403);
    assert.equal((await call(signedRequest(bridgeKey, actor, { action: 'invite' }))).status, 400);
  }),
);
test(
  'one account imports both roles, resumes blind drafts, and cannot change roles by removing a link',
  intake(async ({ participantUrl, bridgeKey, form, data, post, req, ws, s, state, model, root, wait }) => {
    const author = secret(),
      other = secret();
    const api = (action, body = {}, actor = author) =>
      fetch(participantUrl + '/api/profile', signedRequest(bridgeKey, actor, { action, ...body }));
    const list = async (actor = author) => (await api('view', {}, actor)).json();
    const add = (kind, source, actor = author) => api('add', { kind, source }, actor);
    const run = async (current) => {
      const saved = await req('save', { draft: { ...current.draft, models: [model] } }, current);
      await req('run', {}, saved);
      const ready = await wait(saved.id);
      return (await req('invite', { number: 1 }, ready)).secret;
    };
    assert.equal((await post('submit', form, data)).status, 200);
    const oldEntries = ws.saveToDashboard(data.key).key;
    assert.deepEqual(await (await add('entries', oldEntries)).json(), { added: 1 });
    assert.deepEqual(await (await add('entry', data.key)).json(), { added: 0 });
    const [entry] = (await list()).entries;
    assert.equal(entry.title, data.title);
    assert.equal((await api('report', { id: entry.id })).status, 409);
    assert.equal((await api('report', { id: entry.id }, other)).status, 404);
    const invitation = await run(await state());
    const created = await req('create', { title: 'Another contest', sample: true }, await state());
    const another = await run(created);
    const oldReviews = ws.saveReview(another).key;
    ws.saveReview(invitation, oldReviews);
    assert.equal((await add('reviews', oldReviews)).status, 409);
    assert.deepEqual((await list()).reviews, []);
    assert.equal((await add('review', invitation)).status, 409);
    assert.equal((await add('review', another)).status, 200);
    const { reviews, entries } = await list();
    assert.equal(entries.length, 1);
    assert.equal(reviews.length, 1);
    const id = reviews[0].id;
    assert.equal(reviews[0].title, 'Another contest');
    assert.deepEqual(await list(other), { reviews: [], entries: [] });
    assert.equal((await api('load', { id }, other)).status, 403);
    assert.equal((await api('sheet', { id }, other)).status, 410);
    assert.equal((await api('remove', { id }, other)).status, 404);
    const { html } = await (await api('sheet', { id })).json();
    assert.match(html, /data-profile/);
    assert.doesNotMatch(html, /Another contest|Starboard|Demo author|A reply for testing/);
    const sheet = await (await api('load', { id })).json();
    assert.doesNotMatch(JSON.stringify(sheet), /Another contest|Starboard|Demo author|model|packet|token/);
    const draft = {
      current: 1,
      marks: sheet.scenes.flat().map(() => ({
        scores: { voice: 5, agency: 4, continuity: 3, prose: 4 },
        comment: 'Private feedback',
        skipped: false,
      })),
    };
    assert.equal((await api('draft', { id, input: { revision: 0, draft } })).status, 200);
    assert.equal((await list()).reviews[0].stage, 'ready');
    assert.deepEqual(ws.review(another, 'load', {}).draft, draft);
    assert.equal((await api('submit', { id, input: { revision: 0, draft } })).status, 409);
    assert.equal((await api('submit', { id, input: { revision: 1, draft } })).status, 200);
    assert.equal((await list()).reviews[0].stage, 'submitted');
    assert.deepEqual(await (await api('load', { id })).json(), { submitted: true });
    assert.equal((await api('remove', { id: entry.id })).status, 200);
    assert.equal((await add('review', invitation)).status, 409);
    assert.equal((await add('review', invitation, other)).status, 200);
    assert.equal((await add('entry', data.key, other)).status, 409);
    const old = (await list(other)).reviews[0];
    await req('revoke', { number: 1 }, await state());
    assert.deepEqual((await list(other)).reviews, [{ id: old.id, stage: 'unavailable' }]);
    assert.equal((await api('load', { id: old.id }, other)).status, 410);
    const after = createLab(root, undefined, bridgeKey);
    assert.deepEqual(after.workspace.profileOverview(author), await list());
    await after.workspace.close();
    assert.equal(ws.dashboardEntries(oldEntries).entries.length, 1);
    const stored = readdirSync(join(root, 'profiles'))
      .map((name) => readFileSync(join(root, 'profiles', name), 'utf8'))
      .join('');
    for (const value of [
      data.key,
      author,
      other,
      bridgeKey,
      oldEntries,
      oldReviews,
      another,
      'Private feedback',
      'Starboard',
    ])
      assert.ok(!stored.includes(value));
    assert.ok(!JSON.stringify(await ws.state(s.id)).includes(author));
  }),
);

test(
  'contest editing needs an independent site grant and exposes only page settings',
  fixture(async ({ participantUrl, bridgeKey, ws, s, req, model, wait }) => {
    const actor = secret(),
      url = participantUrl + '/api/profile';
    const signed = (operation, fields = {}) =>
      signedRequest(bridgeKey, actor, { action: 'admin', operation, ...fields }, undefined, true);
    const post = (operation, fields) => fetch(url, signed(operation, fields));
    const read = async (operation, fields) => {
      const resp = await post(operation, fields);
      assert.equal(resp.status, 200);
      return resp.json();
    };
    const unprivileged = () => signedRequest(bridgeKey, actor, { action: 'admin', operation: 'list' });
    assert.equal((await fetch(url, unprivileged())).status, 403);
    const spoof = unprivileged();
    spoof.headers['x-lab-scope'] = 'contest-editor';
    assert.equal((await fetch(url, spoof)).status, 403);
    const opts = signed('create', { title: 'Small worlds', sample: true });
    const response = await fetch(url, opts);
    assert.equal(response.status, 200);
    assert.equal((await fetch(url, opts)).status, 403);
    const created = await response.json();
    assert.equal(created.title, 'Small worlds');
    assert.equal(created.page, undefined);
    assert.equal((await ws.state(created.id)).draft.entries.length, 0);
    for (const operation of [
      'run',
      'reset-receipt',
      'invite',
      'finish',
      'save-page',
      'report',
      'upload',
      'delete',
    ]) {
      assert.equal((await post(operation, { id: s.id, version: s.version })).status, 400);
    }
    const image = Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(32), Buffer.from('ffd9', 'hex')]);
    const edit = {
      id: s.id,
      title: 'Tidal pools',
      version: s.version,
      intakeEnabled: true,
      page: { ...pageSettings, listed: true, showCover: true },
      cover: { x: 50, y: 45, zoom: 105, data: image.toString('base64') },
    };
    for (const bad of [
      { page: { ...edit.page, opens: 1000, closes: 1 } },
      { title: ' ' },
      { cover: { reset: true } },
      { cover: { ...edit.cover, x: 505 } },
    ]) {
      assert.equal((await post('save', { ...edit, ...bad })).status, 400);
      assert.equal((await ws.state(s.id)).version, s.version);
    }
    assert.deepEqual(await read('save', { ...edit, draft: { models: [] }, role: 'owner' }), {
      saved: true,
    });
    const saved = await read('read', { id: s.id });
    assert.equal(saved.version, s.version + 1);
    assert.equal(saved.title, edit.title);
    assert.deepEqual(saved.cover, edit.cover);
    assert.equal(saved.intakeEnabled, true);
    assert.equal((await ws.state(s.id)).draft.entries.length, 2);
    assert.equal(ws.publicContest(saved.handle).title, edit.title);
    const rows = await read('list');
    assert.equal(rows.contests.length, 2);
    assert.equal(rows.contests.find((c) => c.id === s.id).intake, 'open');
    assert.equal((await post('save', edit)).status, 400);
    assert.doesNotMatch(
      JSON.stringify([saved, rows]),
      /Demo author|Starboard|secret|ballots|models|feedback|invite|\.jpg|seeds|Player/,
    );
    const updated = await ws.state(s.id);
    const ready = await req('save', { draft: { ...updated.draft, models: [model] } }, updated);
    await req('run', {}, ready);
    await wait(s.id);
    const review = await read('read', { id: s.id });
    assert.equal(review.stage, 'review');
    assert.equal((await post('save', { ...edit, title: 'New title', version: review.version })).status, 400);
    await read('save', {
      ...edit,
      version: review.version,
      cover: { reset: true },
      page: { ...pageSettings, visible: false, showCover: false },
    });
    const hidden = await read('read', { id: s.id });
    assert.equal(hidden.handle, undefined);
    assert.equal(hidden.intakeEnabled, false);
    assert.equal(hidden.cover, undefined);
    assert.equal((await fetch(participantUrl + '/contest/' + saved.handle + '/info')).status, 404);
  }),
);

test(
  'Embedded organizer uses a distinct grant, runs the shared workspace and never issues desktop access',
  fixture(async ({ participantUrl, bridgeKey, model, s, ws, wait, reviewUrl }) => {
    const url = participantUrl + '/api/profile',
      actor = secret();
    function sign(operation, fields = {}) {
      const opts = signedRequest(bridgeKey, actor, { action: 'organizer', operation, ...fields });
      const h = opts.headers;
      h['x-lab-scope'] = 'organizer';
      h['x-lab-signature'] = createHmac('sha256', bridgeKey)
        .update(['creator-lab-organizer-v1', actor, h['x-lab-time'], h['x-lab-nonce'], opts.body].join('\n'))
        .digest('base64url');
      return opts;
    }
    const post = (op, fields) => fetch(url, sign(op, fields));
    const ok = async (op, fields) => {
      const res = await post(op, fields);
      const data = await res.json();
      assert.equal(res.status, 200, data.error);
      return data;
    };
    for (const editor of [false, true]) {
      const opts = signedRequest(
        bridgeKey,
        actor,
        { action: 'organizer', operation: 'state' },
        undefined,
        editor,
      );
      assert.equal((await fetch(url, opts)).status, 403);
      opts.headers['x-lab-scope'] = 'organizer';
      assert.equal((await fetch(url, opts)).status, 403);
    }
    for (const action of ['view', 'admin']) assert.equal((await post('state', { action })).status, 403);
    const request = sign('check');
    assert.equal((await fetch(url, request)).status, 200);
    assert.equal((await fetch(url, request)).status, 403);
    for (const op of ['desktop', 'export', 'path']) assert.equal((await post(op)).status, 400);
    const { html } = await ok('surface');
    assert.match(html, /default-src 'none'/);
    assert.match(html, /<style data-creator-lab-theme="1">/);
    assert.match(html, /The Nunito Project Authors/);
    assert.match(html, /<template id="artwork">data:image\/svg\+xml;base64,/);
    assert.doesNotMatch(html, /localhost:30\d\d|url\(['"]?[^)]*\.ttf/);
    assert.ok(!html.includes(bridgeKey) && !html.includes(actor) && !html.includes(s.id));
    new Script(html.match(/<script>([\s\S]+)<\/script>/)[1]);
    assert.equal((await post('file', { id: s.id, kind: 'key', n: 1 })).status, 400);
    assert.equal(
      (await post('command', { command: { id: s.id, version: s.version, action: 'desktop' } })).status,
      400,
    );
    const state = () => ok('state', { id: s.id });
    const cmd = async (action, fields = {}) => {
      const { id, version } = await state();
      return ok('command', { command: { action, version, id, ...fields } });
    };
    assert.equal((await state()).id, s.id);
    const exported = await ok('file', { id: s.id, kind: 'checks', n: 0 });
    assert.equal(exported.name, 'checks.json');
    assert.deepEqual(JSON.parse(exported.content), JSON.parse(sample('checks.json')));
    assert.equal((await post('file', { id: s.id, kind: 'checks', n: 1 })).status, 400);
    const draft = { ...s.draft, models: [model], judges: 1, minimum: 1 };
    await cmd('save', { draft });
    assert.deepEqual((await ws.state(s.id)).draft.models, [model]);
    await cmd('plan');
    await cmd('run');
    assert.equal((await wait(s.id)).stage, 'review');
    const first = await cmd('invite', { number: 1 });
    assert.ok(first.secret && !JSON.stringify(await state()).includes(first.secret));
    await cmd('revoke', { number: 1 });
    const next = await cmd('invite', { number: 1 });
    assert.notEqual(next.secret, first.secret);
    const submit = (key) =>
      fetch(reviewUrl + '/review/submit', {
        method: 'POST',
        headers: { origin: reviewUrl, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({
          revision: 0,
          draft: {
            current: 0,
            marks: Array.from({ length: 4 }, () => ({
              scores: { voice: 5, prose: 3, continuity: 4, agency: 4 },
              skipped: false,
              comment: 'Organizer test',
            })),
          },
        }),
      });
    assert.ok(!(await submit(first.secret)).ok);
    assert.equal((await submit(next.secret)).status, 200);
    assert.equal((await state()).jury.received, 1);
    await cmd('finish', { preview: true });
    const final = await cmd('finish', { preview: false });
    assert.equal(final.stage, 'final');
    for (const kind of ['table', 'report', 'json', 'sheet']) {
      const file = await ok('file', { kind, id: s.id, n: kind === 'sheet' ? 1 : 0 });
      assert.ok(file.name && file.content);
      if (kind === 'report') assert.match(file.content, /Organizer test/);
    }
  }),
);

test(
  'Scene checks use Metrics validation, persist with the draft, and export only the selected check file',
  fixture(async ({ s, req, get, ws, root, model, wait }) => {
    const original = JSON.parse(sample('checks.json'));
    assert.deepEqual(s.checkEditor.document, original);
    assert.deepEqual(s.checkEditor.lore, [{ ref: 'harbor/island', title: 'Rose Island' }]);
    assert.deepEqual(s.checkEditor.variables, [{ path: 'chat.bells', type: 'number' }]);
    const file = (id) => get('/file?id=' + id + '&kind=checks&n=0');
    assert.deepEqual(await (await file(s.id)).json(), original);
    const draft = { ...s.draft, models: [model] };
    const expectations = structuredClone(original);
    Object.assign(expectations.checks[0], {
      contains: ['A reply'],
      excludes: ['never said'],
      exact_answer: 'A reply',
      contains_any: [['reply', 'answer']],
      occurrence_count: [{ phrase: 'reply', min: 1, max: 1 }],
      word_count: { min: 1, max: 3 },
      line_count: { max: 1 },
      memory_recall: ['reply'],
    });
    expectations.checks[0].options = [{ kind: 'exact_answer', scope: 'speech', severity: 'warning' }];
    expectations.checks[1].cross_turn_repetition = 8;
    expectations.checks[1].no_dialogue = true;
    expectations.checks[1].options = [{ kind: 'no_dialogue', severity: 'warning' }];
    const updated = await req('save', { draft, expectations });
    assert.notEqual(updated.draft.checks, s.draft.checks);
    assert.deepEqual(updated.checkEditor.document, expectations);
    assert.equal(updated.version, s.version + 1);
    assert.deepEqual((await ws.state(s.id)).checkEditor.document, expectations);
    assert.deepEqual(await (await file(s.id)).json(), expectations);
    const first = expectations.checks[0];
    const dir = join(root, s.id, 'files');
    const before = readdirSync(dir);
    for (const checks of [
      [],
      [first, first],
      [{ ...first, turn: 3 }],
      [{ ...first, scenario_id: 'missing' }],
      [{ ...first, absent: first.delivered }],
      [{ ...first, excludes: ['A  REPLY'] }],
      [{ ...first, state_after: { bad: 1 } }],
      [{ ...first, unknown: true }],
      [{ ...first, contains_any: [[]] }],
      [{ ...first, word_count: { max: -1 } }],
    ]) {
      await assert.rejects(
        req('save', { draft, expectations: { ...expectations, checks } }, updated),
        /Invalid expectations|Unknown or duplicate|contradictory/,
      );
    }
    await assert.rejects(req('save', { draft, expectations: null }, s), /another tab/);
    assert.deepEqual(readdirSync(dir), before);
    assert.equal((await ws.state(s.id)).version, updated.version);
    assert.deepEqual((await ws.state(s.id)).checkEditor.document, expectations);
    const copy = await req('copy', { title: 'Independent' }, updated);
    assert.deepEqual(copy.checkEditor.document, expectations);
    const cleared = await req('save', { draft: copy.draft, expectations: null }, copy);
    assert.equal(cleared.draft.checks, undefined);
    assert.equal((await file(copy.id)).ok, false);
    assert.deepEqual(await (await file(s.id)).json(), expectations);
    await req('plan', {}, updated);
    await req('run', {}, updated);
    const done = await wait(s.id);
    assert.equal(done.stage, 'review');
    await assert.rejects(req('save', { draft: done.draft, expectations: null }, done));
    assert.deepEqual(await (await file(done.id)).json(), expectations);
  }),
);

test(
  'Checks on a renamed scene commit atomically, including typed state and a custom lore reference',
  fixture(async ({ s, req, ws }) => {
    const scenes = [{ id: 'shore', turns: ['One'] }];
    const draft = { ...s.draft, scenes };
    await assert.rejects(req('save', { draft }), /Unknown or duplicate/);
    const expectations = {
      format: 'mors.bench.expectations',
      version: '0.1',
      suite_id: 'new-id',
      checks: [
        {
          scenario_id: 'shore',
          turn: 1,
          delivered: ['custom/key'],
          state_after: { 'chat.rings': 0, 'state.world.ready': false, 'chat.meta': [null, 'false'] },
        },
      ],
    };
    const result = await req('save', { draft, expectations });
    assert.deepEqual(result.draft.scenes, scenes);
    assert.deepEqual((await ws.state(result.id)).checkEditor.document, expectations);
  }),
);

test(
  'A legacy draft with stale checks can export a backup and recover without losing scene edits',
  fixture(async ({ s, req, ws, root }) => {
    const path = join(root, s.id, 'files', s.draft.checks + '.asset');
    const original = JSON.parse(sample('checks.json'));
    const stale = structuredClone(original);
    stale.checks[0].scenario_id = 'old-scene';
    writeFileSync(path, JSON.stringify(stale));
    const broken = await ws.state(s.id);
    assert.match(broken.checkEditor.error, /Unknown or duplicate/);
    assert.equal(broken.checkEditor.document, undefined);
    assert.deepEqual(JSON.parse(ws.download(s.id, 'checks', '0').data), stale);
    const repaired = await req('save', { draft: broken.draft, expectations: original }, broken);
    assert.deepEqual(repaired.checkEditor.document, original);
    const draft = structuredClone(repaired.draft);
    draft.scenes[0].turns[0] = 'An edited message';
    const result = await req('save', { draft, expectations: original }, repaired);
    assert.equal(result.draft.scenes[0].turns[0], 'An edited message');
    assert.equal(result.draft.checks, repaired.draft.checks);
  }),
);

test(
  'unscored context experiment survives draft validation and shows separate model costs',
  fixture(async ({ s, model, req, ws }) => {
    const draft = {
      ...s.draft,
      models: [{ ...model, api: 'ollama.chat', context_tokens: 8192 }],
      contextExperiment: { model_id: model.id, context_tokens: 16384 },
    };
    const saved = await req('save', { draft });
    assert.deepEqual((await ws.state(s.id)).draft.contextExperiment, draft.contextExperiment);
    const plan = await req('plan', {}, saved);
    assert.equal(plan.turns, 4);
    assert.equal(plan.replies_per_sheet, 4);
    assert.equal(plan.experiment.turns, 4);
    assert.equal(saved.progress.total, 4);
    assert.equal(saved.progress.experiment.total, 4);
    await assert.rejects(req('save', { draft: { ...draft, models: [] } }, saved), /Ollama/);
    await assert.rejects(
      req(
        'save',
        { draft: { ...draft, contextExperiment: { ...draft.contextExperiment, context_tokens: 8192 } } },
        saved,
      ),
      /exceed/,
    );
    delete draft.contextExperiment;
    const disabled = await req('save', { draft }, saved);
    assert.equal(disabled.progress.experiment, undefined);
    assert.equal((await req('plan', {}, disabled)).experiment, undefined);
  }),
);

test(
  'Long Context Challenge is an optional unscored scene in the organizer',
  fixture(async ({ s, model, req, ws }) => {
    const challenge = {
      id: 'night',
      turns: ['A bell.', 'What did you hear?'],
      checks: [{ scenario_id: 'night', turn: 2, memory_recall: ['bell'] }],
    };
    const draft = {
      ...s.draft,
      models: [{ ...model, api: 'ollama.chat', context_tokens: 8192 }],
      contextExperiment: { model_id: model.id, context_tokens: 16384, challenge },
    };
    const saved = await req('save', { draft });
    assert.deepEqual((await ws.state(s.id)).draft.contextExperiment.challenge, challenge);
    const p = await req('plan', {}, saved);
    assert.equal(p.replies_per_sheet, 4);
    assert.equal(p.challenge.turns, 2 * draft.entries.length * draft.seeds.length * 2);
    assert.equal(saved.progress.challenge.total, p.challenge.turns);
    const invalid = structuredClone(draft);
    invalid.contextExperiment.challenge.turns.pop();
    await assert.rejects(req('save', { draft: invalid }, saved), /turn/);
    delete draft.contextExperiment.challenge;
    const without = await req('save', { draft }, saved);
    assert(!without.progress.challenge);
    assert.equal(without.progress.experiment.total, 4);
  }),
);
