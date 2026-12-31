import {
  existsSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { runSuite, validateSuite, type Turn } from '@mors-rp/bench-runner';
import { analyze } from '@mors-rp/bench-metrics';
import { prepare, collect } from '@mors-rp/bench-judge';
import { readReplies, renderBatch } from '@mors-rp/bench-report';
import { ContestError, expand, json, readSnapshot, type Snapshot } from './plan.js';
import { standings } from './standings.js';
import { renderStandings } from './html.js';

export { planContest, ContestError } from './plan.js';
export type { Standings } from './standings.js';

function save(path: string, data: unknown) {
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
}
function newDir(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  mkdirSync(path, { mode: 0o700 });
}
function seal(snapshot: unknown, key: unknown, experimentDigest?: string, challengeDigests?: string[]) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        challengeDigests
          ? [snapshot, key, experimentDigest, challengeDigests]
          : experimentDigest
            ? [snapshot, key, experimentDigest]
            : [snapshot, key],
      ),
    )
    .digest('hex');
}
export const challengeFiles = {
  baseline: 'challenge-baseline.jsonl',
  larger: 'challenge-larger.jsonl',
} as const;
const windows = ['baseline', 'larger'] as const;
export const experimentFile = 'context-experiment.jsonl';
async function manifest(path: string) {
  const stream = createReadStream(path, 'utf8');
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity }))
      return JSON.parse(line) as { assets: unknown; suite: unknown };
    throw new ContestError('Missing run header');
  } finally {
    stream.destroy();
  }
}
const planFile = 'plan.contest-private.json';
const keyFile = 'private.judge-key.json';
const sealFile = 'binding.contest-private.json';

export interface RunOptions {
  out: string;
  resume?: boolean;
  signal?: AbortSignal;
  onTurn?: (row: Turn) => void;
  onExperimentTurn?: (row: Turn) => void;
  onChallengeTurn?: (row: Turn, window: keyof typeof challengeFiles) => void;
}
export async function runContest(file: string, options: RunOptions) {
  const snapshot = readSnapshot(file);
  const plan = expand(snapshot);
  const root = resolve(options.out);
  const journal = join(root, 'run.jsonl');
  const review = join(root, 'review');
  if (options.resume) {
    if (existsSync(review)) throw new ContestError('Sheets have already been issued. Keep this round fixed.');
    if (!isDeepStrictEqual(json(join(root, planFile)), snapshot))
      throw new ContestError('Contest plan changed. Start a new round.');
  } else {
    await validateSuite(plan.suite);
    if (plan.experiment) await validateSuite(plan.experiment);
    if (plan.challenge) for (const window of windows) await validateSuite(plan.challenge[window]);
    newDir(root);
    save(join(root, planFile), snapshot);
  }
  const lock = join(root, 'contest.lock');
  save(lock, 'Running\n');
  try {
    if (existsSync(review)) throw new ContestError('Sheets have already been issued.');
    const summary = await runSuite(plan.suite, {
      out: journal,
      resume: !!options.resume && existsSync(journal),
      ...(options.signal && { signal: options.signal }),
      ...(options.onTurn && { onTurn: options.onTurn }),
    });
    if (summary.failed || summary.pending || options.signal?.aborted) return { summary, sheets: 0 };
    // Never pass the experiment journal to Judge, standings or the official progress counter.
    // Failed experimental conversations leave gaps in the paired comparison, not in jury sheets.
    let experiment;
    let experimentDigest: string | undefined;
    if (plan.experiment) {
      const out = join(root, experimentFile);
      experiment = await runSuite(plan.experiment, {
        out,
        resume: !!options.resume && existsSync(out),
        ...(options.signal && { signal: options.signal }),
        ...(options.onExperimentTurn && { onTurn: options.onExperimentTurn }),
      });
      if (options.signal?.aborted) return { summary, sheets: 0, experiment };
      const main = await manifest(journal),
        extra = await manifest(out);
      if (!isDeepStrictEqual(main.assets, extra.assets) || !isDeepStrictEqual(extra.suite, plan.experiment))
        throw new ContestError('Experimental inputs differ from the scored run');
      experimentDigest = (await analyze(out, plan.checks)).source_digest;
    }
    const challenge = plan.challenge;
    const challengeDigests: string[] = [];
    const runs: Partial<Record<keyof typeof challengeFiles, Awaited<ReturnType<typeof runSuite>>>> = {};
    if (challenge) {
      const main = await manifest(journal);
      const ids = new Set(challenge.baseline.scenarios.map((s) => s.id));
      const expected = (main.assets as { scenario_id: string }[]).filter((a) => ids.has(a.scenario_id));
      // The short experiment just ran the larger window. Reuse that loaded model first.
      for (const window of ['larger', 'baseline'] as const) {
        const out = join(root, challengeFiles[window]);
        runs[window] = await runSuite(challenge[window], {
          out,
          resume: !!options.resume && existsSync(out),
          ...(options.signal && { signal: options.signal }),
          onTurn: (row) => options.onChallengeTurn?.(row, window),
        });
        if (options.signal?.aborted) return { summary, sheets: 0, experiment, challenge: runs };
        const header = await manifest(out);
        if (
          !isDeepStrictEqual(header.assets, expected) ||
          !isDeepStrictEqual(header.suite, challenge[window])
        )
          throw new ContestError('Long Context Challenge inputs differ from the contest');
      }
      for (const window of windows) {
        const metrics = await analyze(join(root, challengeFiles[window]), challenge.checks);
        challengeDigests.push(metrics.source_digest);
      }
    }
    const metrics = await analyze(journal, plan.checks);
    const { key, sheets } = await prepare(journal, { judges: plan.judges });
    if (key.source_digest !== metrics.source_digest || key.packets[0]!.items.length !== summary.turns)
      throw new ContestError('Journal changed while preparing the round');
    // A round appears only once every sheet and the matching organizer key have been written.
    const temp = mkdtempSync(join(root, '.preparing-'));
    newDir(join(temp, 'sheets'));
    newDir(join(temp, 'returned'));
    for (const sheet of sheets) save(join(temp, 'sheets', sheet.filename), sheet.html);
    save(join(temp, keyFile), key);
    save(join(temp, sealFile), {
      digest: seal(snapshot, key, experimentDigest, challenge && challengeDigests),
    });
    save(join(temp, 'run.metrics.json'), metrics);
    renameSync(temp, review);
    return {
      summary,
      sheets: sheets.length,
      ...(experiment && { experiment }),
      ...(challenge && { challenge: runs }),
    };
  } finally {
    unlinkSync(lock);
  }
}

// Rounds already in review have a sealed Metrics 0.4 snapshot. Permit only
// the exact old projection when all newly added measurements are empty.
function matchesRecordedMetrics(saved: unknown, current: Awaited<ReturnType<typeof analyze>>) {
  if (isDeepStrictEqual(saved, current)) return true;
  if (
    current.totals.checks.no_dialogue.planned ||
    current.attempts.some((a) => a.status === 'ok' && a.checks.some((c) => c.severity || c.scope))
  )
    return false;
  const legacy = structuredClone(current);
  const totals = [
    legacy.totals,
    ...legacy.models.flatMap((m) => [m.totals, ...m.scenarios.map((s) => s.totals)]),
  ];
  for (const t of totals) {
    Reflect.deleteProperty(t.checks, 'no_dialogue');
    for (const c of Object.values(t.checks)) {
      Reflect.deleteProperty(c, 'warnings');
      Reflect.deleteProperty(c, 'diagnostic_passed');
    }
  }
  return isDeepStrictEqual(saved, legacy);
}

export async function finishContest(
  round: string,
  { out, preview = false }: { out: string; preview?: boolean },
) {
  const review = join(round, 'review');
  const snapshot = json(join(round, planFile)) as Snapshot;
  const key = json(join(review, keyFile));
  const plan = expand(snapshot);
  const extraPath = join(round, experimentFile);
  const extra = plan.experiment ? await analyze(extraPath, plan.checks) : undefined;
  const readChallenge = async (window: keyof typeof challengeFiles) => {
    const file = join(round, challengeFiles[window]);
    return {
      metrics: await analyze(file, plan.challenge!.checks),
      ...(plan.includeReplies && {
        replies: await readReplies(file, { includeRequests: plan.includeRequests }),
      }),
    };
  };
  const challenge = plan.challenge && {
    baseline: await readChallenge('baseline'),
    larger: await readChallenge('larger'),
  };
  const digests = challenge && windows.map((w) => challenge[w].metrics.source_digest);
  if (
    !isDeepStrictEqual(
      { digest: seal(snapshot, key, extra?.source_digest, digests) },
      json(join(review, sealFile)),
    )
  )
    throw new ContestError(
      'Contest plan or organizer key changed after sheet generation, or the experiment no longer matches',
    );
  const returned = join(review, 'returned');
  const names = readdirSync(returned, { withFileTypes: true }).filter((f) => !f.name.startsWith('.'));
  if (names.some((f) => !f.isFile() || !f.name.endsWith('.ballot.json')))
    throw new ContestError('Only completed .ballot.json files belong in review/returned');
  const ballots = names.map((f) => json(join(returned, f.name)));
  const jury = ballots.length ? collect(key, ballots) : undefined;
  const metrics = await analyze(join(round, 'run.jsonl'), plan.checks);
  if (!matchesRecordedMetrics(json(join(review, 'run.metrics.json')), metrics))
    throw new ContestError('Run or Metrics changed after sheet generation');
  const result = standings(plan, metrics, jury, preview);
  const placements = new Map(
    result.entries.map(({ id, score, rank }) => [id, { rank, score, entries: result.entries.length }]),
  );
  const replies = plan.includeReplies
    ? await readReplies(join(round, 'run.jsonl'), { includeRequests: plan.includeRequests })
    : undefined;
  const comparison = extra && {
    metrics: extra,
    ...(challenge && { challenge }),
    ...(plan.includeReplies && {
      replies: await readReplies(extraPath, { includeRequests: plan.includeRequests }),
    }),
  };
  const reports = renderBatch(metrics, plan.participants, jury, placements, replies, comparison);
  const table = renderStandings(result);
  newDir(out);
  newDir(join(out, 'reports'));
  for (const file of reports) save(join(out, 'reports', file.filename), file.html);
  if (preview) {
    const votes = new Map(jury?.items.map((i) => [i.line, i.votes.length]));
    const gaps = metrics.attempts
      .filter((a) => a.status === 'ok' && (votes.get(a.line) ?? 0) < plan.minReviews)
      .map(({ line, model_id, scenario_id, seed, turn }) => ({
        line,
        model_id,
        scenario_id,
        seed,
        turn,
        reviews: votes.get(line) ?? 0,
      }));
    save(join(out, 'gaps.contest-private.json'), gaps);
  }
  save(join(out, 'results.standings.json'), result);
  save(join(out, 'results.standings.html'), table);
  return {
    stage: result.stage,
    received: result.received,
    judges: result.judges,
    reports: reports.length,
    below_minimum: result.entries.reduce((n, e) => n + e.below_minimum, 0),
  };
}
