import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const pkg = JSON.parse(readFileSync('packages/endpoint/package.json', 'utf8'));
const runner = JSON.parse(readFileSync('packages/runner/package.json', 'utf8'));
const metrics = JSON.parse(readFileSync('packages/metrics/package.json', 'utf8'));
const reporter = JSON.parse(readFileSync('packages/report/package.json', 'utf8'));
const judge = JSON.parse(readFileSync('packages/judge/package.json', 'utf8'));
const contest = JSON.parse(readFileSync('packages/contest/package.json', 'utf8'));
const contestArchive = resolve('artifacts', 'mors-rp-bench-contest-' + contest.version + '.tgz');
const judgeArchive = resolve('artifacts', 'mors-rp-bench-judge-' + judge.version + '.tgz');
const reportArchive = resolve('artifacts', 'mors-rp-bench-report-' + reporter.version + '.tgz');
const metricsArchive = resolve('artifacts', 'mors-rp-bench-metrics-' + metrics.version + '.tgz');
const runnerArchive = resolve('artifacts', 'mors-rp-bench-runner-' + runner.version + '.tgz');
const archive = resolve('artifacts', 'mors-rp-bench-endpoint-' + pkg.version + '.tgz');
const dir = mkdtempSync(join(tmpdir(), 'bench-package-'));
const opts = { cwd: dir, encoding: 'utf8' };
const bin = join(dir, 'node_modules/.bin/mors-bench-endpoint');
let child;
try {
  writeFileSync(join(dir, 'package.json'), '{"private":true}');
  execFileSync(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      '--prefer-offline',
      archive,
      runnerArchive,
      metricsArchive,
      reportArchive,
      judgeArchive,
      contestArchive,
    ],
    opts,
  );
  assert.match(execFileSync(bin, ['--help'], opts), /inspect/);
  const script = 'node_modules/@mors-rp/bench-endpoint/examples/tavern.jsonl';
  child = spawn(bin, ['serve', '--port', '0', '--script', script], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  const [, port] = line.match(/127\.0\.0\.1:(\d+)$/);
  const response = await fetch('http://127.0.0.1:' + port + '/v1/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer test-credential', 'content-type': 'application/json' },
    body: '{"prompt":"Hello from the archive"}',
  });
  assert.equal((await response.json()).choices[0].text, 'The barkeep looks up.');
  const summary = execFileSync(bin, ['inspect', 'captures.jsonl'], opts);
  assert.match(summary, /Hello from the archive/);
  assert.doesNotMatch(readFileSync(join(dir, 'captures.jsonl'), 'utf8'), /test-credential/);
  console.log(pkg.name + '@' + pkg.version + ' passed installation and CLI smoke tests.');
  const runnerBin = join(dir, 'node_modules/.bin/mors-bench-runner');
  const suite = JSON.parse(
    readFileSync(join(dir, 'node_modules/@mors-rp/bench-runner/examples/endpoint.json'), 'utf8'),
  );
  suite.models[0].base_url = 'http://127.0.0.1:' + port;
  writeFileSync(join(dir, 'suite.json'), JSON.stringify(suite));
  const invoke = (...args) => JSON.parse(execFileSync(runnerBin, args, opts));
  assert.deepEqual(invoke('plan', 'suite.json'), { conversations: 1, turns: 2 });
  const args = ['run', 'suite.json', '--out', 'results.jsonl'];
  const completed = invoke(...args);
  assert.equal(completed.successful_turns, 2);
  assert.deepEqual(invoke(...args, '--resume'), completed);
  assert.deepEqual(invoke('inspect', 'results.jsonl'), completed);
  assert.equal(invoke('inspect', 'results.jsonl', '--transcripts')[0].messages.length, 5);
  assert.equal(readFileSync(join(dir, 'results.jsonl'), 'utf8').trim().split('\n').length, 3);
  const lighthouse = 'node_modules/@mors-rp/bench-runner/examples/lighthouse/';
  const keeper = JSON.parse(readFileSync(join(dir, lighthouse, 'suite.json'), 'utf8'));
  keeper.models[0].base_url = suite.models[0].base_url;
  const config = keeper.scenarios[0].mors;
  config.card = lighthouse + config.card;
  config.preset = lighthouse + config.preset;
  config.lorebooks[0].path = lighthouse + config.lorebooks[0].path;
  writeFileSync(join(dir, 'keeper.json'), JSON.stringify(keeper));
  assert.equal(invoke('run', 'keeper.json', '--out', 'keeper.jsonl').completed, 1);
  assert.equal(invoke('export-traces', 'keeper.jsonl', '--out', 'traces').exported, 2);
  const trace = JSON.parse(readFileSync(join(dir, 'traces/1-bench-missed-ferry-17-1.trace.json'), 'utf8'));
  assert.equal(trace.turns[0].entries[0].result, 'delivered');
  assert.equal(trace.turns[0].commit.status, 'committed');
  console.log(runner.name + '@' + runner.version + ' passed installation and CLI smoke tests.');
  const metricsBin = join(dir, 'node_modules/.bin/mors-bench-metrics');
  const checks = 'node_modules/@mors-rp/bench-metrics/examples/keeper.json';
  const report = JSON.parse(
    execFileSync(metricsBin, ['keeper.jsonl', '--expect', checks, '--format', 'json'], opts),
  );
  assert.equal(report.totals.lore.delivered, 1);
  assert.equal(report.totals.checks.delivered.passed, 1);
  assert.equal(report.totals.checks.absent.passed, 1);
  assert.equal(report.totals.checks.state_after.failed, 2);
  console.log(metrics.name + '@' + metrics.version + ' passed installation and CLI smoke tests.');
  const reportBin = join(dir, 'node_modules/.bin/mors-bench-report');
  execFileSync(reportBin, ['keeper.jsonl', '--expect', checks, '--out', 'keeper.html'], opts);
  const html = readFileSync(join(dir, 'keeper.html'), 'utf8');
  assert.match(html, /State mismatch · chat.bells/);
  assert.match(html, /data:font\/ttf;base64,/);
  assert.doesNotMatch(html, /What brings you here|eastern lighthouse|Rose Island/);
  console.log(reporter.name + '@' + reporter.version + ' passed installation and CLI smoke tests.');
  const judgeBin = join(dir, 'node_modules/.bin/mors-bench-judge');
  execFileSync(judgeBin, ['prepare', 'keeper.jsonl', '--out', 'round'], opts);
  const sheet = readFileSync(join(dir, 'round/sheets/sheet-001.judge.html'), 'utf8');
  assert.doesNotMatch(sheet, /missed-ferry|bench-main|chat.bells|harbor\/island/);
  const data = JSON.parse(sheet.match(/<script type="application\/json" id="data">([\s\S]+?)<\/script>/)[1]);
  writeFileSync(
    join(dir, 'test.ballot.json'),
    JSON.stringify({
      format: 'mors.bench.ballot',
      version: '0.1',
      packet: data.packet,
      items: data.scenes.flat().map(({ token }) => ({
        token,
        scores: { voice: 4, prose: 5, continuity: 3, agency: 4 },
        comment: 'Packaged review',
      })),
    }),
  );
  execFileSync(
    judgeBin,
    ['collect', '--key', 'round/private.judge-key.json', 'test.ballot.json', '--out', 'results.jury.json'],
    opts,
  );
  execFileSync(reportBin, ['keeper.jsonl', '--jury', 'results.jury.json', '--out', 'reviewed.html'], opts);
  const reviewed = readFileSync(join(dir, 'reviewed.html'), 'utf8');
  assert.match(reviewed, /Packaged review/);
  assert.ok(!reviewed.includes(data.packet));
  console.log(judge.name + '@' + judge.version + ' passed installation and CLI smoke tests.');
  const contestBin = join(dir, 'node_modules/.bin/mors-bench-contest');
  cpSync(join(dir, 'node_modules/@mors-rp/bench-contest/examples'), join(dir, 'contest'), {
    recursive: true,
  });
  const example = join(dir, 'contest/suite.json');
  const template = JSON.parse(readFileSync(example, 'utf8'));
  template.models[0].base_url = suite.models[0].base_url;
  writeFileSync(example, JSON.stringify(template));
  const contestCLI = (...args) => JSON.parse(execFileSync(contestBin, args, opts));
  const contestChecks = join(dir, 'contest/checks.json');
  const expectations = JSON.parse(readFileSync(contestChecks, 'utf8'));
  Object.assign(expectations.checks[0], {
    exact_answer: 'The exact answer',
    options: [{ kind: 'exact_answer', severity: 'warning', scope: 'speech' }],
    contains_any: [['hello', 'welcome']],
    occurrence_count: [{ phrase: 'hello', max: 1 }],
    word_count: { min: 1 },
    line_count: { max: 1 },
    memory_recall: ['81'],
  });
  expectations.checks[1].cross_turn_repetition = 8;
  writeFileSync(contestChecks, JSON.stringify(expectations));
  const manifest = 'contest/contest.json';
  const manifestPath = join(dir, manifest);
  const privateReport = JSON.parse(readFileSync(manifestPath, 'utf8'));
  writeFileSync(manifestPath, JSON.stringify({ ...privateReport, include_replies: true, include_requests: true }));
  assert.equal(contestCLI('plan', manifest).entries, 2);
  assert.equal(contestCLI('run', manifest, '--out', 'competition').sheets, 2);
  assert.equal(contestCLI('finish', 'competition', '--preview', '--out', 'preview').below_minimum, 4);
  const review = join(dir, 'competition/review');
  for (const n of [1, 2]) {
    const sheet = readFileSync(join(review, 'sheets/sheet-00' + n + '.judge.html'), 'utf8');
    const packet = JSON.parse(
      sheet.match(/<script type="application\/json" id="data">([\s\S]+?)<\/script>/)[1],
    );
    const items = packet.scenes
      .flat()
      .map(({ token }) => ({
        token,
        scores: { voice: 4, prose: 5, continuity: 3, agency: 4 },
        comment: 'Private feedback',
      }));
    writeFileSync(
      join(review, 'returned', n + '.ballot.json'),
      JSON.stringify({
        format: 'mors.bench.ballot',
        version: '0.1',
        packet: packet.packet,
        items,
      }),
    );
  }
  assert.equal(contestCLI('finish', 'competition', '--out', 'final').reports, 2);
  const table = readFileSync(join(dir, 'final/results.standings.html'), 'utf8');
  assert.match(table, /Final standings/);
  assert.doesNotMatch(table, /Private feedback|Demo author/);
  const personal = readFileSync(join(dir, 'final/reports/entry-01.report.html'), 'utf8');
  assert.match(personal, /Private feedback/);
  assert.match(personal, /The spoken reply did not match the requested answer/);
  assert.match(personal, /data-warning="true"/);
  assert.match(personal, /<b>User request<\/b>/);
  assert.match(personal, /How can I get to Rose Island/);
  assert.doesNotMatch(table, /How can I get to Rose Island/);
  assert.match(personal, /<blockquote dir="auto">/);
  assert.doesNotMatch(personal, /Read the reply in the journal/);
  assert.match(personal, /No cross-turn repetition/);
  const lab = spawn(join(dir, 'node_modules/.bin/mors-creator-lab'), ['--port', '0'], {
    cwd: dir,
    env: { ...process.env, HOME: dir, USERPROFILE: dir, CREATOR_LAB_BRIDGE_KEY: undefined },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    const [ready] = await once(createInterface({ input: lab.stdout }), 'line', {
      signal: AbortSignal.timeout(10000),
    });
    const url = ready.match(/http:\/\/127\.0\.0\.1:\d+\/$/)[0];
    const theme = ['stage.css', 'nunito.ttf', 'mark.svg', 'coast.svg', 'OFL.txt'];
    for (const asset of [...theme, '', 'app.js', 'lab.css', 'wordmark.svg']) {
      const res = await fetch(url + asset);
      assert.equal(res.status, 200, asset);
      assert.ok((await res.arrayBuffer()).byteLength > 0);
    }
    const response = await fetch(url + 'api/state', { headers: { 'x-creator-lab': '1' } });
    const { draft, access, participantOrigin, id, version } = await response.json();
    const pageData = await fetch(url + 'api/action', {
      method: 'POST',
      headers: { 'x-creator-lab': '1', 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        version,
        action: 'save-page',
        intakeEnabled: false,
        page: { visible: true, showCover: false, description: 'Sample', rules: 'Original entries' },
      }),
    });
    const pageUrl = participantOrigin + '/contest/' + (await pageData.json()).page.handle;
    assert.match(await (await fetch(pageUrl)).text(), /About the contest/);
    assert.equal((await (await fetch(pageUrl + '/info')).json()).phase, 'closed');
    const directory = await fetch(participantOrigin + '/');
    assert.equal(directory.url, participantOrigin + '/contests');
    assert.match(await directory.text(), /Creator contests/);
    const { contests } = await (await fetch(participantOrigin + '/api/contests')).json();
    assert.equal(contests.length, 1);
    assert.equal(participantOrigin + '/contest/' + contests[0].handle, pageUrl);
    for (const asset of [
      '/contest.js', '/contest.css', '/contests.css', '/contests.js', '/regatta.svg',
      ...theme.map((name) => '/' + name),
      '/public-ui.js', '/dawn.svg', '/night.svg',
    ])
      assert.equal((await fetch(participantOrigin + asset)).status, 200);
    assert.match(participantOrigin, /^http:\/\/127\.0\.0\.1:\d+$/);
    for (const asset of [
      '/submit', '/entry', '/participant.css', '/participant.js', '/lab.css', '/mark.svg',
      '/me', '/dashboard.js', '/private-ui.js', '/dashboard.css', '/dashboard-ui.js',
    ])
      assert.equal((await fetch(participantOrigin + asset)).status, 200);
    assert.match(await (await fetch(participantOrigin+'/me')).text(), /My entries/);
    assert.match(await (await fetch(participantOrigin+'/profile')).text(), /My reviews/);
    assert.equal((await fetch(participantOrigin+'/api/profile', { method:'POST' })).status,403);
    assert.equal((await fetch(participantOrigin+'/api/me/entries')).status,404);
    assert.equal((await fetch(participantOrigin + '/api/state')).status, 404);
    assert.equal(draft.entries.length, 2);
    assert.equal(access.mode, 'local');
    assert.match(access.reviewUrl, /^http:\/\/127\.0\.0\.1:\d+\/review$/);
    assert.match(await (await fetch(access.reviewUrl)).text(), /Submit review/);
    assert.match(await (await fetch(access.reviewUrl + '/me')).text(), /My reviews/);
    for (const asset of [...theme, 'reviews.js', 'dashboard-ui.js', 'reviews.css', 'dashboard.css', 'lab.css',
      'participant.css', 'mark.svg', 'wordmark.svg', 'dawn.svg', 'nunito.ttf'])
      assert.equal((await fetch(access.reviewUrl + '/' + asset)).status, 200);
    assert.equal((await fetch(access.reviewUrl + '/me/reviews')).status, 404);
    assert.equal((await fetch(new URL('/api/state', access.reviewUrl))).status, 404);
  } finally {
    if (lab.exitCode === null && lab.kill()) await once(lab, 'exit');
  }
  // The host can set up its own key using the installed CLI, without a source checkout.
  const setup = () => execFileSync(join(dir, 'node_modules/.bin/mors-creator-lab'), ['--setup-key'], {
    ...opts,
    timeout: 10000,
    env: { ...process.env, HOME: dir, USERPROFILE: dir, CREATOR_LAB_BRIDGE_KEY: undefined },
  });
  const keyFile = join(dir, '.config/mors-creator-lab/bridge.key');
  setup();
  const firstKey = readFileSync(keyFile, 'utf8').trim();
  assert.match(firstKey, /^[A-Za-z0-9_-]{43}$/);
  setup();
  assert.equal(readFileSync(keyFile, 'utf8').trim(), firstKey);
  console.log(contest.name + '@' + contest.version + ' passed installation and CLI smoke tests.');
} finally {
  if (child && child.exitCode === null && child.kill()) await once(child, 'exit');
  rmSync(dir, { recursive: true, force: true });
}
