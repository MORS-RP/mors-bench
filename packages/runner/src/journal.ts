import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Ajv } from 'ajv';
import type { HistoryMessage } from '@mors-rp/engine';
import type { AssetRecord, MorsTurn } from './mors.js';
import type { Failure, Reply } from './chat.js';
import { parseSuite, plan, RunnerError, schema, type Message, type Suite } from './suite.js';

export const runnerVersion: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

interface Header {
  format: 'mors.bench.run';
  version: '0.1';
  runner_version: string;
  created_at: string;
  suite: Suite;
  assets?: AssetRecord[];
}

export interface Turn {
  format: 'mors.bench.turn';
  version: '0.1';
  model_id: string;
  scenario_id: string;
  seed: number;
  turn: number;
  user: string;
  started_at: string;
  duration_ms: number;
  result: Reply | Failure;
  mors?: MorsTurn;
}

const valid = new Ajv().addSchema(schema('suite')).compile<Header | Turn>(schema('result'));

function parseLine(line: string, n: number): Header | Turn {
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    throw new RunnerError('Broken JSON at result line ' + n);
  }
  if (!valid(obj)) throw new RunnerError('Invalid result at line ' + n);
  return obj;
}

interface Progress {
  history: (HistoryMessage & Message)[];
  failure?: Failure;
  complete: boolean;
}

export interface Transcript {
  model_id: string;
  scenario_id: string;
  seed: number;
  status: 'complete' | 'failed' | 'pending';
  messages: Message[];
  failure?: Failure;
}

export class Journal {
  private jobs = new Map<string, Progress>();
  private successful = 0;
  private errors = 0;

  constructor(
    readonly header: Header,
    private retainCompleted = false,
  ) {
    const ids = header.suite.scenarios.filter((s) => s.mors).map((s) => s.id);
    if (
      ids.length !== (header.assets?.length ?? 0) ||
      ids.some((id, i) => header.assets?.[i]?.scenario_id !== id)
    )
      throw new RunnerError('Missing or inconsistent MORS input manifest');
  }

  // Suite ids cannot contain slashes. Never mix histories across profiles or seeds.
  progress(model: string, scenario: string, seed: number) {
    const key = [model, scenario, seed].join('/');
    let job = this.jobs.get(key);
    if (!job) {
      job = { history: [], complete: false };
      this.jobs.set(key, job);
    }
    return job;
  }

  apply(record: Turn) {
    const { model_id, scenario_id, seed, user, turn, result } = record;
    const suite = this.header.suite;
    const scenario = suite.scenarios.find((s) => s.id === scenario_id);
    const job = this.progress(model_id, scenario_id, seed);
    if (
      !suite.models.some((m) => m.id === model_id) ||
      !suite.seeds.includes(seed) ||
      !scenario ||
      job.complete ||
      turn !== job.history.length / 2 + 1 ||
      !!scenario.mors !== !!record.mors ||
      (record.mors &&
        (!!record.mors.assistant !== (result.status === 'ok') ||
          record.mors.trace.run.seed !== String(seed))) ||
      scenario.turns[turn - 1] !== user
    )
      throw new RunnerError(
        'Inconsistent result for ' + model_id + '/' + scenario_id + '/' + seed + ' turn ' + turn,
      );

    if (result.status === 'error') {
      job.failure = result;
      this.errors++;
    } else {
      delete job.failure;
      this.successful++;
      job.history.push(
        { id: 'u' + turn, role: 'user', content: user, ...record.mors?.user },
        {
          id: 'a' + turn,
          role: 'assistant',
          content: result.assistant,
          raw: result.assistant,
          ...record.mors?.assistant,
        },
      );
      if (turn === scenario.turns.length) {
        job.complete = true;
        if (!this.retainCompleted) job.history = []; // Resume only needs interrupted histories.
      }
    }
  }

  summary() {
    const totals = plan(this.header.suite);
    let completed = 0,
      failed = 0;
    for (const job of this.jobs.values()) {
      if (job.complete) completed++;
      if (job.failure) failed++;
    }
    return {
      ...totals,
      completed,
      failed,
      pending: totals.conversations - completed - failed,
      successful_turns: this.successful,
      failed_attempts: this.errors,
    };
  }

  transcripts(): Transcript[] {
    const suite = this.header.suite;
    const conversations: Transcript[] = [];
    for (const [key, job] of this.jobs) {
      const [model_id, scenario_id, seed] = key.split('/') as [string, string, string];
      const scenario = suite.scenarios.find((s) => s.id === scenario_id)!;
      const messages: Message[] = [];
      const greeting = this.header.assets?.find((a) => a.scenario_id === scenario_id)?.greeting;
      if (greeting !== undefined) messages.push({ role: 'assistant', content: greeting });
      messages.push(
        ...(scenario.initial_messages ?? []),
        ...job.history.map(({ role, content }) => ({ role, content })),
      );
      if (job.failure) messages.push({ role: 'user', content: scenario.turns[job.history.length / 2]! });
      conversations.push({
        model_id,
        scenario_id,
        seed: Number(seed),
        messages,
        status: job.complete ? 'complete' : job.failure ? 'failed' : 'pending',
        ...(job.failure ? { failure: job.failure } : {}),
      });
    }
    return conversations;
  }
}

export function startJournal(suite: Suite, assets: AssetRecord[]) {
  return new Journal({
    format: 'mors.bench.run',
    version: '0.1',
    created_at: new Date().toISOString(),
    runner_version: runnerVersion,
    suite,
    ...(assets.length && { assets }),
  });
}

export async function readJournal(
  path: string,
  retainCompleted = false,
  onTurn?: (turn: Turn, suite: Suite) => void,
) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let journal: Journal | undefined;
  let n = 0;
  try {
    for await (const line of lines) {
      const row = parseLine(line, ++n);
      if (n === 1 && row.format === 'mors.bench.run') {
        parseSuite(row.suite);
        journal = new Journal(row, retainCompleted);
      } else if (journal && row.format === 'mors.bench.turn') {
        journal.apply(row);
        onTurn?.(row, journal.header.suite);
      } else {
        throw new RunnerError('Expected exactly one run header on line 1');
      }
    }
  } finally {
    lines.close();
  }
  if (!journal) throw new RunnerError('Empty result file');
  return journal;
}
