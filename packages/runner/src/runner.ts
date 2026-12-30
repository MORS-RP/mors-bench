import {
  appendFileSync,
  closeSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { chat } from './chat.js';
import { readJournal, runnerVersion, startJournal, type Turn } from './journal.js';
import { parseSuite, plan, RunnerError, type Suite } from './suite.js';
import { withScenes, prepareTurn, type AssetRecord } from './mors.js';

export {
  parseSuite,
  plan,
  RunnerError,
  type Suite,
  type Scenario,
  type Model,
  type Message,
  type MorsConfig,
} from './suite.js';
export type { MorsTurn } from './mors.js';
export type { Turn, Transcript } from './journal.js';
export type { Reply, Failure } from './chat.js';

export interface RunOptions {
  out: string;
  baseDir?: string;
  resume?: boolean;
  signal?: AbortSignal;
  onTurn?: (record: Turn) => void;
}

export async function inspect(path: string) {
  return (await readJournal(path)).summary();
}

/** Visit validated attempts in file order, including failures and resumed turns. */
export async function scanJournal(path: string, visit: (turn: Turn, suite: Suite) => void) {
  const journal = await readJournal(path, false, visit);
  return {
    suite: journal.header.suite,
    runner_version: journal.header.runner_version,
    summary: journal.summary(),
  };
}

export async function transcripts(path: string) {
  return (await readJournal(path, true)).transcripts();
}

export async function exportTraces(path: string, dir: string) {
  let exported = 0;
  await readJournal(path, false, (row) => {
    if (!row.mors) return;
    if (!exported) mkdirSync(dir, { mode: 0o700 });
    const name = [++exported, row.model_id, row.scenario_id, row.seed, row.turn].join('-') + '.trace.json';
    writeFileSync(join(dir, name), JSON.stringify(row.mors.trace, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  });
  return { exported };
}

export async function validateSuite(input: unknown, baseDir = process.cwd()) {
  const suite = parseSuite(input);
  return withScenes(suite, baseDir, async () => plan(suite));
}

export async function runSuite(input: unknown, options: RunOptions) {
  const suite = parseSuite(structuredClone(input));
  return withScenes(suite, options.baseDir ?? process.cwd(), async (scenes) => {
    const assets = [...scenes.values()].map((s) => s.assets);
    return withJournal(suite, assets, options, async (journal, save) => {
      for (const model of suite.models) {
        for (const scenario of suite.scenarios) {
          const scene = scenes.get(scenario.id);
          for (const seed of suite.seeds) {
            const job = journal.progress(model.id, scenario.id, seed);
            if (job.complete) continue;
            for (let i = job.history.length / 2; i < scenario.turns.length; i++) {
              if (options.signal?.aborted) return;
              const user = scenario.turns[i]!;
              const prepared = scene && (await prepareTurn(scene, model, seed, job.history, user, i + 1));
              const messages = prepared?.messages ?? [
                ...(scenario.initial_messages ?? []),
                ...job.history.map(({ role, content }) => ({ role, content })),
                { role: 'user' as const, content: user },
              ];
              const started_at = new Date().toISOString();
              const start = performance.now();
              const result = await chat(model, messages, seed, suite.timeout_ms ?? 120000, options.signal);
              const row: Turn = {
                format: 'mors.bench.turn',
                version: '0.1',
                model_id: model.id,
                scenario_id: scenario.id,
                seed,
                turn: i + 1,
                user,
                started_at,
                duration_ms: Math.round(performance.now() - start),
                result,
                ...(prepared && { mors: await prepared.finish(result) }),
              };
              journal.apply(row);
              save(row);
              options.onTurn?.(structuredClone(row));
              if (result.status === 'error') break;
            }
          }
        }
      }
    });
  });
}

async function withJournal(
  suite: Suite,
  assets: AssetRecord[],
  options: RunOptions,
  run: (journal: ReturnType<typeof startJournal>, save: (turn: Turn) => void) => Promise<void>,
) {
  const { out } = options;
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const lock = out + '.lock';
  try {
    closeSync(openSync(lock, 'wx', 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new RunnerError('Result file locked. Check for an active runner before removing a stale .lock.');
    throw error;
  }

  let fd: number | undefined;
  try {
    const journal = options.resume ? await readJournal(out) : startJournal(suite, assets);
    // 0.2.2 exposes the journal reader without changing generation or saved histories.
    const legacy =
      (!assets.length && journal.header.runner_version === '0.2.0') ||
      (runnerVersion === '0.2.2' && journal.header.runner_version === '0.2.1');
    if (
      !isDeepStrictEqual(suite, journal.header.suite) ||
      (!legacy && runnerVersion !== journal.header.runner_version)
    )
      throw new RunnerError('Cannot resume with a different suite or Runner version');
    if (!isDeepStrictEqual(assets, journal.header.assets ?? []))
      throw new RunnerError('Cannot resume after a MORS input file changed');
    fd = openSync(out, options.resume ? 'a+' : 'wx', 0o600);
    let prefix = '';
    if (options.resume) {
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, fstatSync(fd).size - 1);
      if (last[0] !== 10) prefix = '\n';
    }
    const save = (row: Turn | typeof journal.header) => {
      appendFileSync(fd!, prefix + JSON.stringify(row) + '\n');
      fsyncSync(fd!);
      prefix = '';
    };
    if (!options.resume) save(journal.header);

    await run(journal, save);
    return journal.summary();
  } finally {
    if (fd !== undefined) closeSync(fd);
    unlinkSync(lock);
  }
}
