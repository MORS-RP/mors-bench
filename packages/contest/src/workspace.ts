import { randomUUID, createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  cpSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { intakePhase, publicStandings, readPage, type PageSettings } from './public-page.js';
import type { Standings } from './standings.js';
import {
  createSecret,
  digestSecret,
  keyPattern,
  readSubmission,
  storeEntry,
  SubmissionError,
  type Submission,
} from './submissions.js';
import { Ajv } from 'ajv';
import {
  inspect,
  parseSuite,
  validateSuite,
  RunnerError,
  type Model,
  type Turn,
} from '@mors-rp/bench-runner';
import { collect, JudgeError, type Key, type Ballot } from '@mors-rp/bench-judge';
import { ReportError } from '@mors-rp/bench-report';
import { MetricsError, validateExpectations, type Expectations, type Report } from '@mors-rp/bench-metrics';
import { summarize } from './standings.js';
import {
  ContestError,
  planContest,
  runContest,
  finishContest,
  experimentFile,
  challengeFiles,
} from './contest.js';
import { json, experimentSuite, validateChallenge, type ContextExperiment } from './plan.js';
import { type Profile, type SavedEntry, type SavedReview, type LinkKind, mergeLinks } from './profiles.js';
import {
  type Invitations,
  newInvitation,
  clearDraft,
  readDraft,
  draftPath,
  validateDraft,
  readPassages,
  toBallot,
  ReviewError,
} from './reviews.js';

const label = { type: 'string', pattern: '\\S', maxLength: 200 };
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$' };
const asset = { type: 'string', pattern: '^[a-f0-9-]{36}$' };
const positive = { type: 'integer', minimum: 1, maximum: 100 };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const list = (items: unknown, minItems = 0, maxItems = 1000) => ({
  type: 'array',
  items,
  minItems,
  maxItems,
});
const files = {
  preset: asset,
  card: asset,
  lorebooks: list(
    object({ file: asset, binding: id, kind: { enum: ['character', 'persona', 'chat', 'global'] } }),
    0,
    100,
  ),
};
type Upload = 'card' | 'preset' | 'lore' | 'checks';
type Assets = {
  preset?: string;
  card?: string;
  lorebooks?: { file: string; binding: string; kind: string }[];
};
type Draft = {
  title: string;
  judges: number;
  minimum: number;
  includeReplies?: boolean;
  includeRequests?: boolean;
  contextExperiment?: ContextExperiment;
  seeds: number[];
  models: Model[];
  entries: (Assets & { id: string; title: string; author?: string })[];
  scenes: { id: string; turns: string[] }[];
  shared: Assets;
  checks?: string;
  player: string;
};
const validate = new Ajv({ ownProperties: true }).compile<Draft>(
  object(
    {
      title: label,
      judges: positive,
      minimum: positive,
      includeReplies: { type: 'boolean' },
      includeRequests: { type: 'boolean' },
      contextExperiment: object(
        {
          model_id: id,
          context_tokens: { type: 'integer', minimum: 2, maximum: 2147483647 },
          challenge: object({
            id,
            turns: list({ type: 'string', pattern: '\\S', maxLength: 50000 }, 1),
            checks: list({ type: 'object' }),
          }),
        },
        ['model_id', 'context_tokens'],
      ),
      seeds: { ...list({ type: 'integer', minimum: 0, maximum: 2147483647 }, 1, 100), uniqueItems: true },
      models: list({ type: 'object' }, 0, 100),
      entries: list(object({ ...files, id, title: label, author: label }, ['id', 'title'])),
      scenes: list(
        object({ id, turns: list({ type: 'string', pattern: '\\S', maxLength: 50000 }, 1) }),
        1,
        100,
      ),
      shared: object(files, []),
      checks: asset,
      player: label,
    },
    ['title', 'judges', 'minimum', 'seeds', 'models', 'entries', 'scenes', 'shared', 'player'],
  ),
);
interface Cover {
  file: string;
  x: number;
  y: number;
  zoom: number;
}
interface State {
  id: string;
  version: number;
  draft: Draft;
  created: number;
  cover?: Cover;
  invitations?: Invitations;
  closedReviews?: Record<string, { total: number; skipped: number }>;
  intake?: string;
  page?: PageSettings & { handle: string };
  submissions?: Submission[];
  output?: { folder: string; digest: string; preview: boolean; finalizedAt?: number };
}
type Progress = {
  total: number;
  done: number;
  errors: number;
  last?: string;
  error?: string;
  stopping?: boolean;
  experiment?: { total: number; done: number; errors: number };
  challenge?: { total: number; done: number; errors: number };
};
const example = (name: string) => new URL('../examples/' + name, import.meta.url);
const neutral = new URL('../organizer/neutral.mors.json', import.meta.url);
const uuid = /^[a-f0-9-]{36}$/;
function save(path: string, value: unknown) {
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, path);
}
function directory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}
function fileMeta(dir: string, ref: string, kind: Upload) {
  if (!uuid.test(ref)) throw new ContestError('Invalid file reference');
  const meta = json(join(dir, 'files', ref + '.json')) as { kind: Upload; name: string };
  if (meta.kind !== kind) throw new ContestError('Please choose the correct file type');
  return meta;
}
function upload(dir: string, kind: Upload, name: string, bytes: Buffer) {
  if (
    !['card', 'preset', 'lore', 'checks'].includes(kind) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 255
  )
    throw new ContestError('Choose a supported file');
  if (bytes.length > 16 * 1024 * 1024 || !bytes.length)
    throw new ContestError('Choose a non-empty file up to 16 MiB');
  const png = kind === 'card' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (!png) {
    const data = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (
      !data ||
      (kind === 'card'
        ? typeof (data.data ?? data).name !== 'string'
        : data.format !==
          ({ preset: 'mors.preset', lore: 'mors.lore', checks: 'mors.bench.expectations' } as const)[kind])
    )
      throw new ContestError('This file does not match the selected type.');
  }
  const ref = randomUUID();
  const files = directory(join(dir, 'files'));
  writeFileSync(join(files, ref + '.asset'), bytes, { mode: 0o600, flag: 'wx' });
  save(join(files, ref + '.json'), { name, kind });
  return ref;
}
function setup(dir: string, d: Draft, replacement?: Expectations | null) {
  if (!validate(d))
    throw new ContestError(
      'Invalid contest settings at ' +
        (validate.errors![0]?.instancePath || '/') +
        '. Check required fields and IDs.',
    );
  if (d.includeRequests && !d.includeReplies)
    throw new ContestError('User requests require model replies in private reports');
  if (d.minimum > d.judges) throw new ContestError('Required ratings cannot exceed the number of jurors.');
  if (new Set(d.entries.map((e) => e.id.toLowerCase())).size !== d.entries.length)
    throw new ContestError('Entry IDs must be unique.');
  const names: Record<string, string> = {};
  function use(ref: string, kind: Upload) {
    names[ref] = fileMeta(dir, ref, kind).name;
    return 'files/' + ref + '.asset';
  }
  function assets(a: Assets) {
    return {
      ...(a.card && { card: use(a.card, 'card') }),
      ...(a.preset && { preset: use(a.preset, 'preset') }),
      ...(a.lorebooks?.length && {
        lorebooks: a.lorebooks.map(({ file, ...b }) => ({ ...b, path: use(file, 'lore') })),
      }),
    };
  }
  const entries = d.entries.map(({ id, title, author, ...a }) => {
    const mors = assets(a);
    if (!Object.keys(mors).length) throw new ContestError('Attach a card, preset or lorebook to each entry.');
    return { id, title, ...(author && { author }), mors };
  });
  const checks = replacement === undefined && d.checks ? use(d.checks, 'checks') : undefined;
  const expectations = checks ? (json(join(dir, checks)) as Expectations) : (replacement ?? undefined);
  const shared = {
    preset: 'neutral.mors.json',
    ...assets(d.shared),
    persona: { name: d.player },
    trace: 'redacted',
  };
  const suite = {
    format: 'mors.bench.suite',
    version: '0.1',
    id: expectations?.suite_id ?? 'lab',
    models: d.models,
    seeds: d.seeds,
    scenarios: d.scenes.map((s) => ({ ...s, mors: shared })),
  };
  const template = parseSuite({
    ...suite,
    models: d.models.length
      ? d.models
      : [
          {
            id: 'empty',
            api: 'ollama.chat',
            model: 'none',
            base_url: 'http://127.0.0.1:11434',
            max_tokens: 64,
          },
        ],
  });
  experimentSuite(template, d.contextExperiment);
  if (d.contextExperiment?.challenge) validateChallenge(template, d.contextExperiment.challenge);
  const contest = {
    ...(d.contextExperiment && { context_experiment: d.contextExperiment }),
    format: 'mors.bench.contest',
    version: '0.1',
    title: d.title,
    judges: d.judges,
    min_reviews: d.minimum,
    ...(d.includeReplies && { include_replies: true }),
    ...(d.includeRequests && { include_requests: true }),
    entries,
    suite: 'suite.json',
    ...(checks && { expectations: checks }),
  };
  return { contest, suite, names, expectations, template };
}
// Only offer references from shared files. Never send participant assets, variable defaults
// or lore text to the editor. Individual entries may override these files.
function checkChoices(dir: string, shared: Assets) {
  const lore: { ref: string; title: string }[] = [];
  const variables: { path: string; type: string }[] = [];
  type Declarations = { namespace?: string; variables?: { name: string; scope?: string; type?: string }[] };
  function add(data: Declarations | undefined, prefix: string) {
    if (!Array.isArray(data?.variables)) return;
    for (const v of data.variables) {
      if (typeof v?.name !== 'string' || (v.scope && v.scope !== 'chat')) continue;
      const path = prefix + '.' + v.name;
      if (/^(chat|state\.[a-z][a-z0-9_]{0,63})\.[a-z][a-z0-9_]{0,63}$/.test(path))
        variables.push({ path, type: typeof v.type === 'string' ? v.type : 'string' });
    }
  }
  // setup has already checked each file reference and its kind.
  if (shared.preset) add(json(join(dir, 'files', shared.preset + '.asset')) as Declarations, 'chat');
  for (const { binding, file } of shared.lorebooks ?? []) {
    const data = json(join(dir, 'files', file + '.asset')) as {
      entries?: { id: string; title?: string }[];
      book?: { state?: Declarations };
    };
    if (Array.isArray(data.entries)) {
      for (const e of data.entries) {
        if (typeof e?.id !== 'string' || !/^[^\s/]+$/.test(e.id)) continue;
        lore.push({
          ref: binding + '/' + e.id,
          title: typeof e.title === 'string' ? e.title.slice(0, 100) : '',
        });
      }
    }
    const decl = data.book?.state;
    if (typeof decl?.namespace === 'string') add(decl, 'state.' + decl.namespace);
  }
  return { lore, variables };
}

function create(root: string, title: string, sample: boolean) {
  const uid = randomUUID(),
    dir = directory(join(root, uid));
  const copy = (kind: Upload, name: string) => upload(dir, kind, name, readFileSync(example(name)));
  const draft: Draft = {
    title,
    judges: 2,
    minimum: 1,
    seeds: [17],
    player: sample ? 'Rowan' : 'Player',
    models: [],
    entries: [],
    scenes: [{ id: 'opening', turns: ['I pause in the doorway. “Is this a bad time?”'] }],
    shared: {},
  };
  if (sample) {
    draft.scenes = [
      { id: 'crossing', turns: JSON.parse(readFileSync(example('suite.json'), 'utf8')).scenarios[0].turns },
    ];
    draft.shared = {
      preset: copy('preset', 'keeper.mors.json'),
      lorebooks: [{ file: copy('lore', 'harbor.mors.json'), binding: 'harbor', kind: 'character' }],
    };
    draft.checks = copy('checks', 'checks.json');
    draft.entries = JSON.parse(readFileSync(example('contest.json'), 'utf8')).entries.map(
      (e: { id: string; title: string; author: string; mors: { card: string } }) => ({
        id: e.id,
        title: e.title,
        author: e.author,
        card: copy('card', e.mors.card),
      }),
    );
  }
  writeFileSync(join(dir, 'neutral.mors.json'), readFileSync(neutral), { flag: 'wx', mode: 0o600 });
  const state: State = { id: uid, version: 1, draft, created: Date.now() };
  save(join(dir, 'state.json'), state);
  return uid;
}
function panel(dir: string) {
  const review = join(dir, 'round/review');
  const key = json(join(review, 'private.judge-key.json')) as Key;
  const folder = join(review, 'returned');
  const ballots = readdirSync(folder)
    .filter((n) => n.endsWith('.ballot.json'))
    .sort()
    .map((n) => json(join(folder, n)) as Ballot);
  const result = ballots.length ? collect(key, ballots) : undefined;
  const digest = createHash('sha256').update(JSON.stringify(ballots)).digest('hex');
  const sheets = key.packets.map(({ id }, index) => {
    const vote = ballots.find((b) => b.packet === id);
    return { number: index + 1, ratings: vote ? vote.items.filter((i) => i.scores !== null).length : null };
  });
  return {
    key,
    result,
    ballots,
    folder,
    sheets,
    digest,
    counts: result?.items.map((i) => i.votes.length) ?? key.packets[0]!.items.map(() => 0),
  };
}
function feedback(dir: string, draft: Draft, result: ReturnType<typeof collect>) {
  const metrics = json(join(dir, 'round/review/run.metrics.json')) as Report;
  const rows = new Map(metrics.attempts.map((row) => [row.line, row]));
  const groups = draft.entries.map(() => [] as typeof result.items);
  for (const item of result.items) {
    const row = rows.get(item.line)!;
    const index = Number(row.scenario_id.match(/^entry-(\d+)\.scene-/)?.[1]) - 1;
    groups[index]!.push(item);
  }
  return groups.map((items) => {
    const scores = summarize(items, draft.minimum);
    const comments = items.flatMap((item) => {
      const row = rows.get(item.line)!;
      const scene = draft.scenes[Number(row.scenario_id.split('.scene-')[1]) - 1]!;
      return item.votes
        .filter((v) => v.comment)
        .map((v) => ({
          text: v.comment,
          model: row.model_id,
          scene: scene.id,
          turn: row.turn,
          seed: row.seed,
        }));
    });
    return { ...scores, comments };
  });
}
function importBallots(dir: string, input: unknown[], replace?: number) {
  if (!Array.isArray(input) || !input.length) throw new ContestError('Select a completed ballot.');
  const { key, ballots, folder } = panel(dir);
  collect(key, input);
  const files = input as Ballot[];
  if (!replace && files.some((f) => ballots.some((b) => f.packet === b.packet)))
    throw new ContestError('A ballot for this sheet has already been returned. Use Replace on that sheet.');
  if (
    replace !== undefined &&
    (!Number.isSafeInteger(replace) ||
      files.length !== 1 ||
      files[0]!.packet !== key.packets[replace - 1]?.id ||
      !ballots.some((b) => b.packet === files[0]!.packet))
  )
    throw new ContestError('This ballot does not match the selected sheet.');
  for (const vote of files) save(join(folder, vote.packet + '.ballot.json'), vote);
}
const current = (dir: string) => json(join(dir, 'state.json')) as State;
const reviewReady = (dir: string) => existsSync(join(dir, 'round/review'));
const hasRound = (dir: string) => existsSync(join(dir, 'round/plan.contest-private.json'));

export function userError(e: unknown) {
  if (
    e instanceof ContestError ||
    e instanceof RunnerError ||
    e instanceof JudgeError ||
    e instanceof ReportError ||
    e instanceof MetricsError
  )
    return e.message;
  if (e instanceof SyntaxError) return 'Invalid JSON. Check your file and try again.';
  return 'Could not complete the request. Check the file format and local permissions.';
}
type CoverUpdate = { x: number; y: number; zoom: number; reset: boolean; data: string };
type Command = CoverUpdate & {
  action: string;
  cover?: CoverUpdate;
  page: unknown;
  intakeEnabled: boolean;
  entry: string;
  number: number;
  id: string;
  version: number;
  title: string;
  sample: boolean;
  draft: Draft;
  expectations?: Expectations | null;
  name: string;
  kind: Upload;
  ballots: unknown[];
  replace?: number;
  preview: boolean;
};
function initialProgress(d: Draft): Progress {
  const count = total(d);
  return {
    total: count,
    done: 0,
    errors: 0,
    ...(d.contextExperiment?.challenge && {
      challenge: {
        total: 2 * d.entries.length * d.seeds.length * d.contextExperiment.challenge.turns.length,
        done: 0,
        errors: 0,
      },
    }),
    ...(d.contextExperiment && { experiment: { total: count / d.models.length, done: 0, errors: 0 } }),
  };
}
function total(d: Draft) {
  return (
    d.entries.length * d.models.length * d.seeds.length * d.scenes.reduce((n, s) => n + s.turns.length, 0)
  );
}
function revision(dir: string, s: State) {
  s.version++;
  save(join(dir, 'state.json'), s);
}
// Each new image is private until explicitly selected for the local contest page.
function setCover(dir: string, s: State, c: CoverUpdate) {
  const old = s.cover?.file;
  if (c.reset === true) delete s.cover;
  else {
    const { x, y, zoom } = c;
    if (
      ![x, y, zoom].every(Number.isInteger) ||
      x < 0 ||
      x > 100 ||
      y < 0 ||
      y > 100 ||
      zoom < 100 ||
      zoom > 300
    )
      throw new ContestError('Invalid cover position or zoom.');
    let file = old;
    if (c.data !== undefined) {
      if (typeof c.data !== 'string') throw new ContestError('Choose an image.');
      const bytes = Buffer.from(c.data, 'base64');
      if (
        bytes.length < 32 ||
        bytes.length > 8 * 1024 * 1024 ||
        bytes.readUInt16BE() !== 0xffd8 ||
        bytes[2] !== 255 ||
        bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
      )
        throw new ContestError('Choose a valid cover image.');
      file = randomUUID() + '.jpg';
      writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 });
    }
    if (!file) throw new ContestError('Choose a cover image first.');
    s.cover = { file, x, y, zoom };
  }
  if (old !== s.cover?.file && s.page) s.page.showCover = false;
}
function saveWithCover(dir: string, s: State, old: string | undefined) {
  revision(dir, s);
  if (old && old !== s.cover?.file) unlinkSync(join(dir, old));
}
function build(dir: string, d: Draft) {
  const { suite, contest } = setup(dir, d);
  if (!d.entries.length || !d.models.length)
    throw new ContestError('Add at least one entry and select a model first.');
  save(join(dir, 'suite.json'), suite);
  save(join(dir, 'manifest.json'), contest);
  return join(dir, 'manifest.json');
}
export class Workspace {
  private active?:
    { id: string; stop: AbortController; progress: Progress; finished: Promise<void> } | undefined;
  private busy = false;
  private readonly feedbackCache = new Map<string, { digest: string; value: ReturnType<typeof feedback> }>();
  private readonly links = new Map<string, { id: string; number: number }>();
  private readonly forms = new Map<string, string>();
  private readonly pages = new Map<string, string>();
  private readonly receipts = new Map<string, string>();
  constructor(readonly root: string) {
    directory(root);
    const contests = this.list();
    if (!contests.length) create(root, 'The Last Ferry', true);
    for (const c of contests) {
      const state = current(this.dir(c.id));
      if (state.page?.visible) this.pages.set(state.page.handle, c.id);
      if (c.stage === 'draft' && state.intake) this.forms.set(state.intake, c.id);
      for (const row of state.submissions ?? []) this.receipts.set(row.digest, c.id);
      if (c.stage !== 'review') continue;
      for (const [number, invite] of Object.entries(state.invitations ?? {}))
        this.links.set(invite.secret, { id: c.id, number: Number(number) });
    }
  }
  private dir(id: string) {
    if (typeof id !== 'string' || !uuid.test(id) || !existsSync(join(this.root, id, 'state.json')))
      throw new ContestError('Unknown contest.');
    return join(this.root, id);
  }
  list(forEditor = false) {
    return readdirSync(this.root, { withFileTypes: true })
      .filter(
        (f) => f.isDirectory() && uuid.test(f.name) && existsSync(join(this.root, f.name, 'state.json')),
      )
      .map(({ name }) => {
        const dir = join(this.root, name);
        const s = current(dir);
        const stage = this.status(dir, s);
        const row = { id: name, title: s.draft.title, created: s.created, stage };
        if (!forEditor) return row;
        return {
          ...row,
          handle: s.page?.visible ? s.page.handle : undefined,
          listed: !!s.page?.visible && s.page.listed !== false,
          entries: s.draft.entries.length,
          intake: intakePhase(stage === 'draft' && !!s.intake, s.page),
          closes: s.page?.closes,
        };
      })
      .sort((a, b) => b.created - a.created);
  }
  // The account editor has no access to the organizer's private entries, ballots or run settings.
  contestEditor(id: string) {
    const dir = this.dir(id);
    const s = current(dir);
    const stage = this.status(dir, s);
    const { handle, ...page } = s.page ?? { handle: undefined };
    const cover = s.cover;
    return {
      id,
      title: s.draft.title,
      version: s.version,
      stage,
      handle: s.page?.visible ? handle : undefined,
      page: s.page ? page : undefined,
      intakeEnabled: stage === 'draft' && !!s.intake,
      cover: cover
        ? { x: cover.x, y: cover.y, zoom: cover.zoom, data: this.cover(id).toString('base64') }
        : undefined,
    };
  }
  private status(dir: string, s: State) {
    return this.active?.id === s.id
      ? 'running'
      : s.output && !s.output.preview
        ? 'final'
        : reviewReady(dir)
          ? 'review'
          : hasRound(dir)
            ? 'paused'
            : 'draft';
  }
  async state(id: string) {
    const dir = this.dir(id),
      s = current(dir);
    const stage = this.status(dir, s);
    const { names, template, expectations } = setup(dir, s.draft);
    let checksError: string | undefined;
    try {
      validateExpectations(expectations, template);
    } catch (e) {
      // Drafts from earlier versions may have dangling checks. Keep them recoverable.
      checksError = userError(e);
    }
    let progress: Progress = initialProgress(s.draft);
    if (this.active?.id === id) progress = this.active.progress;
    else if (stage !== 'draft' && existsSync(join(dir, 'progress.json')))
      progress = json(join(dir, 'progress.json')) as Progress;
    let jury, results;
    if (reviewReady(dir)) {
      const { sheets, counts, digest, ballots, result } = panel(dir);
      if (result && this.feedbackCache.get(id)?.digest !== digest)
        this.feedbackCache.set(id, { digest, value: feedback(dir, s.draft, result) });
      const votes = ballots.flatMap((b) => b.items).filter((m) => m.scores !== null);
      jury = {
        feedback: result ? this.feedbackCache.get(id)?.value : undefined,
        sheets: sheets.map((sheet) => {
          const invite = s.invitations?.[sheet.number];
          if (!invite || sheet.ratings !== null || stage !== 'review') return sheet;
          if (invite.expires <= Date.now()) return { ...sheet, expires: invite.expires };
          return { ...sheet, expires: invite.expires, reviewed: readDraft(dir, invite)?.reviewed ?? 0 };
        }),
        received: ballots.length,
        missing: counts.filter((n) => n < s.draft.minimum).length,
        ratings: votes.length,
        comments: votes.filter((m) => m.comment.trim()).length,
      };
      if (s.output?.digest === digest) {
        const folder = join(dir, 'outputs', s.output.folder);
        results = {
          table: json(join(folder, 'results.standings.json')),
          gaps: s.output.preview ? json(join(folder, 'gaps.contest-private.json')) : [],
        };
      }
    }
    const intakeEnabled = stage === 'draft' && !!s.intake;
    const intakeStatus = intakePhase(intakeEnabled, s.page);
    return {
      id,
      version: s.version,
      page: s.page,
      intakeEnabled,
      intakeStatus,
      accepting: intakeStatus === 'open',
      submissions: (s.submissions ?? []).map(({ entry, received }) => ({ entry, received })),
      draft: s.draft,
      checkEditor: {
        ...checkChoices(dir, s.draft.shared),
        ...(checksError ? { error: checksError } : { document: expectations }),
      },
      cover: s.cover,
      stage,
      names,
      progress,
      jury,
      results,
      contests: this.list(),
      running: this.active?.id,
    };
  }
  private visiblePage(handle: string) {
    const id = this.pages.get(handle);
    if (id) {
      const dir = this.dir(id),
        s = current(dir);
      if (s.page?.visible && s.page.handle === handle) return { dir, s, page: s.page };
    }
    throw new SubmissionError(404, 'This contest page is unavailable.');
  }
  private publicSummary(dir: string, s: State, page: PageSettings, now: number) {
    const { opens, closes, results } = page;
    const stage = this.status(dir, s);
    const phase = stage === 'draft' ? intakePhase(!!s.intake, page, now) : stage;
    const cover = page.showCover ? s.cover : undefined;
    // Project fields explicitly. Neither the full standings nor workspace state is public.
    return {
      title: s.draft.title,
      opens,
      closes,
      results,
      phase,
      ...(cover && {
        cover: {
          x: cover.x,
          y: cover.y,
          zoom: cover.zoom,
          revision: createHash('sha256').update(cover.file).digest('hex').slice(0, 12),
        },
      }),
    };
  }
  publicContests(now = Date.now()) {
    // The catalog never needs to open ballots, standings or report files.
    const cards = [];
    for (const handle of this.pages.keys()) {
      const { dir, s, page } = this.visiblePage(handle);
      if (page.listed === false) continue;
      const summary = this.publicSummary(dir, s, page, now);
      const { phase, opens, closes, results } = summary;
      const future = phase === 'upcoming' || (phase === 'closed' && opens != null && opens > now);
      const category = phase === 'final' ? 'completed' : future ? 'upcoming' : 'active';
      const finalizedAt = phase === 'final' ? s.output?.finalizedAt : undefined;
      const excerpt = Array.from(page.description.replace(/\s+/g, ' '));
      const card = {
        handle,
        category,
        ...summary,
        ...(finalizedAt != null && { finalizedAt }),
        excerpt: excerpt.length > 300 ? excerpt.slice(0, 299).join('') + '…' : excerpt.join(''),
      };
      const priority = phase === 'open' ? 0 : category === 'active' ? 1 : future ? 2 : 3;
      const date =
        phase === 'open'
          ? closes
          : future
            ? opens
            : phase === 'final'
              ? -(finalizedAt ?? closes ?? s.created)
              : results;
      cards.push({ card, priority, date: date ?? Number.MAX_SAFE_INTEGER });
    }
    return cards
      .sort(
        (a, b) =>
          a.priority - b.priority ||
          a.date - b.date ||
          a.card.title.localeCompare(b.card.title, 'en') ||
          a.card.handle.localeCompare(b.card.handle),
      )
      .map((row) => row.card);
  }
  publicContest(handle: string) {
    const { dir, s, page } = this.visiblePage(handle);
    const summary = this.publicSummary(dir, s, page, Date.now());
    return {
      ...summary,
      description: page.description,
      rules: page.rules,
      ...(summary.phase === 'final' && {
        standings: publicStandings(
          JSON.parse(this.download(s.id, 'json', '0').data.toString('utf8')) as Standings,
        ),
      }),
    };
  }
  publicArtwork(handle: string) {
    const { s, page } = this.visiblePage(handle);
    if (!page.showCover || !s.cover) throw new SubmissionError(404, 'No public cover.');
    return this.cover(s.id);
  }
  pageFormKey(handle: string) {
    const { s } = this.visiblePage(handle);
    if (!s.intake) throw new SubmissionError(410, 'Submissions are closed.');
    this.openContest(s.intake);
    return s.intake;
  }
  private openContest(secret: string) {
    const id = this.forms.get(secret);
    if (id) {
      const dir = this.dir(id),
        s = current(dir);
      if (s.intake === secret && this.status(dir, s) === 'draft') {
        const phase = intakePhase(true, s.page);
        if (phase === 'open') return { dir, s };
        if (phase === 'upcoming') throw new SubmissionError(409, 'Submissions have not opened yet.');
      }
    }
    throw new SubmissionError(410, 'Submissions are closed or this link is no longer valid.');
  }
  submissionForm(secret: string) {
    const { s } = this.openContest(secret);
    return { contest: s.draft.title };
  }
  async submitEntry(secret: string, input: unknown) {
    if (this.busy) throw new SubmissionError(503, 'Creator Lab is busy. Please try again.');
    const { dir, s } = this.openContest(secret);
    const data = readSubmission(input),
      digest = digestSecret(data.key);
    if (this.receipts.has(digest)) {
      if (this.receipts.get(digest) === s.id) return { received: true };
      throw new SubmissionError(409, 'Start a new submission.');
    }
    if (s.draft.entries.length >= 1000) throw new SubmissionError(409, 'This contest is full.');
    this.busy = true;
    const written: string[] = [];
    try {
      const entry = storeEntry(data, (kind, name, bytes) => {
        const ref = upload(dir, kind, name, bytes);
        written.push(ref);
        return ref;
      });
      // Compile exactly one scene with the same overrides as the runner. This never calls a model.
      const { suite, contest } = setup(dir, { ...s.draft, entries: [entry] });
      const scene = suite.scenarios[0]!;
      try {
        await validateSuite(
          {
            ...suite,
            models: [
              {
                id: 'validation',
                model: 'none',
                api: 'ollama.chat',
                base_url: 'http://127.0.0.1:11434',
                max_tokens: 64,
              },
            ],
            scenarios: [{ ...scene, mors: { ...scene.mors, ...contest.entries[0]!.mors } }],
          },
          dir,
        );
      } catch (e) {
        throw new SubmissionError(
          400,
          e instanceof RunnerError
            ? e.message
            : 'These files could not be loaded. Check the character card and MORS formats.',
        );
      }
      s.draft.entries.push(entry);
      // Validation can span the deadline. Recheck before committing the work.
      this.openContest(secret);
      (s.submissions ??= []).push({ entry: entry.id, digest, received: Date.now() });
      revision(dir, s);
      this.receipts.set(digest, s.id);
      return { received: true };
    } catch (error) {
      for (const ref of written)
        for (const ext of ['.asset', '.json']) unlinkSync(join(dir, 'files', ref + ext));
      throw error;
    } finally {
      this.busy = false;
    }
  }
  private receipt(digest: string, saved?: SavedEntry) {
    const id = this.receipts.get(digest);
    if (id && (!saved || saved.contest === id)) {
      const dir = this.dir(id),
        s = current(dir);
      const row = s.submissions?.find((v) => v.digest === digest);
      const index = s.draft.entries.findIndex((e) => e.id === row?.entry);
      if (row && index >= 0 && (!saved || saved.entry === row.entry))
        return { dir, s, row, index, stage: this.status(dir, s) };
    }
    throw new SubmissionError(403, 'This private link is invalid. Ask the organizer for a replacement.');
  }
  entryStatus(secret: string) {
    return this.receiptStatus(this.receipt(digestSecret(secret)));
  }
  private receiptStatus({ dir, s, row, index, stage }: ReturnType<Workspace['receipt']>) {
    const entry = s.draft.entries[index]!;
    const files = [];
    if (entry.card) files.push({ type: 'Character card', name: fileMeta(dir, entry.card, 'card').name });
    if (entry.preset) files.push({ type: 'Preset', name: fileMeta(dir, entry.preset, 'preset').name });
    for (const b of entry.lorebooks ?? [])
      files.push({ type: 'Lorebook', name: fileMeta(dir, b.file, 'lore').name });
    return { contest: s.draft.title, title: entry.title, received: row.received, files, stage };
  }
  entryReport(secret: string) {
    return this.receiptReport(this.receipt(digestSecret(secret)));
  }
  private receiptReport({ s, index, stage }: ReturnType<Workspace['receipt']>) {
    if (stage !== 'final')
      throw new SubmissionError(409, 'Your report will be available when results are final.');
    return this.download(s.id, 'report', String(index));
  }
  private profilePath(owner: string) {
    return join(this.root, 'profiles', owner + '.json');
  }
  private profile(owner: string): Profile {
    const file = this.profilePath(owner);
    if (!existsSync(file)) return { entries: [], reviews: [], roles: {} };
    return json(file) as Profile;
  }
  profileOverview(key: string) {
    const p = this.profile(digestSecret(key));
    return { ...this.listEntries(p.entries), ...this.listReviews(p.reviews) };
  }
  private profileSources(kind: LinkKind, source: string): (SavedEntry | SavedReview)[] {
    if (!keyPattern.test(source)) throw new SubmissionError(400, 'Use a complete private link.');
    if (kind === 'entry') {
      const digest = digestSecret(source);
      const { s, row } = this.receipt(digest);
      return [{ id: '', digest, contest: s.id, entry: row.entry }];
    }
    if (kind === 'entries') {
      const rows = this.dashboard(source);
      const valid = this.listEntries(rows).entries;
      return rows.filter((_, i) => !('unavailable' in valid[i]!));
    }
    try {
      if (kind === 'review') {
        const { s, number } = this.assignment(source);
        return [{ id: '', digest: digestSecret(source), contest: s.id, number }];
      }
      if (kind === 'reviews') {
        const rows = this.reviewer(source);
        const valid = this.listReviews(rows).reviews;
        return rows.filter((_, i) => !!valid[i] && 'title' in valid[i]!);
      }
    } catch (error) {
      if (error instanceof ReviewError)
        throw new SubmissionError(403, 'The jury link is invalid, expired or no longer available.');
      throw error;
    }
    throw new SubmissionError(400, 'Unsupported link.');
  }
  addProfileLink(kind: LinkKind, source: string, key: string) {
    const owner = digestSecret(key);
    const profile = this.profile(owner);
    const rows = this.profileSources(kind, source);
    if (!rows.length) throw new SubmissionError(409, 'This dashboard has no available items to import.');
    const added = mergeLinks(profile, rows);
    if (added) {
      directory(join(this.root, 'profiles'));
      save(this.profilePath(owner), profile);
    }
    return { added };
  }
  removeProfileItem(key: string, id: string) {
    const owner = digestSecret(key);
    const profile = this.profile(owner);
    const count = profile.entries.length + profile.reviews.length;
    profile.entries = profile.entries.filter((item) => item.id !== id);
    profile.reviews = profile.reviews.filter((item) => item.id !== id);
    if (profile.entries.length + profile.reviews.length === count)
      throw new SubmissionError(404, 'Item unavailable.');
    save(this.profilePath(owner), profile);
    return { removed: true };
  }
  profileReport(key: string, id: string) {
    const item = this.profile(digestSecret(key)).entries.find((row) => row.id === id);
    if (!item) throw new SubmissionError(404, 'Entry unavailable.');
    return this.receiptReport(this.receipt(item.digest, item));
  }
  profileReview(key: string, id: string, action: string, input: unknown) {
    const profile = this.profile(digestSecret(key));
    return this.readSavedReview(profile.reviews, id, action, input);
  }
  // A dashboard holds references to receipts, never bearer keys, names or cached reports.
  private dashboardPath(key: string) {
    return join(this.root, 'participants', digestSecret(key) + '.json');
  }
  private dashboard(key: string) {
    const file = this.dashboardPath(key);
    if (!existsSync(file))
      throw new SubmissionError(
        403,
        'This dashboard link is invalid. Check your private link or use an entry link.',
      );
    return json(file) as SavedEntry[];
  }
  saveToDashboard(receiptKey: string, key?: string) {
    if (typeof receiptKey !== 'string' || !keyPattern.test(receiptKey))
      throw new SubmissionError(400, 'Use a private entry link.');
    const rows = key ? this.dashboard(key) : [];
    const digest = digestSecret(receiptKey);
    const { s, row } = this.receipt(digest);
    const existing = rows.find((item) => item.contest === s.id && item.entry === row.entry);
    if (existing?.digest === digest) return { added: false };
    if (existing) existing.digest = digest;
    else rows.push({ id: randomUUID(), contest: s.id, entry: row.entry, digest });
    const token = key ?? createSecret();
    directory(join(this.root, 'participants'));
    save(this.dashboardPath(token), rows);
    return key ? { added: true } : { added: true, key: token };
  }
  dashboardEntries(key: string) {
    return this.listEntries(this.dashboard(key));
  }
  private listEntries(rows: SavedEntry[]) {
    const entries = rows.map((item) => {
      // Recheck identity on every read so a revoked link cannot follow a new submission.
      try {
        const receipt = this.receipt(item.digest, item);
        const page = receipt.s.page;
        return {
          id: item.id,
          ...this.receiptStatus(receipt),
          ...(page?.visible && page.listed !== false && { page: page.handle }),
        };
      } catch (error) {
        if (error instanceof SubmissionError && error.status === 403)
          return { id: item.id, unavailable: true };
        throw error;
      }
    });
    return { entries };
  }
  dashboardContains(key: string, receiptKey: string) {
    if (!keyPattern.test(receiptKey)) throw new SubmissionError(400, 'Use a private entry link.');
    const digest = digestSecret(receiptKey);
    const { s, row } = this.receipt(digest);
    return {
      saved: this.dashboard(key).some(
        (item) => item.digest === digest && item.contest === s.id && item.entry === row.entry,
      ),
    };
  }
  forgetEntry(key: string, id: string) {
    const rows = this.dashboard(key);
    const kept = rows.filter((row) => row.id !== id);
    if (kept.length === rows.length) throw new SubmissionError(404, 'Entry unavailable.');
    save(this.dashboardPath(key), kept);
    return { removed: true };
  }
  dashboardReport(key: string, id: string) {
    const item = this.dashboard(key).find((row) => row.id === id);
    if (!item) throw new SubmissionError(404, 'Entry unavailable.');
    return this.receiptReport(this.receipt(item.digest, item));
  }
  hasLink(secret: string) {
    return this.links.has(secret);
  }
  private reviewerPath(key: string) {
    return join(this.root, 'reviewers', digestSecret(key) + '.json');
  }
  hasReviewer(key: string) {
    return existsSync(this.reviewerPath(key));
  }
  private reviewer(key: string) {
    const file = this.reviewerPath(key);
    if (!existsSync(file)) throw new ReviewError(403);
    return json(file) as SavedReview[];
  }
  saveReview(invitation: string, key?: string) {
    const rows = key ? this.reviewer(key) : [];
    const { s, number } = this.assignment(invitation);
    const digest = digestSecret(invitation);
    const existing = rows.find((row) => row.contest === s.id && row.number === number);
    if (existing?.digest === digest) return { added: false };
    // A replacement invitation must be added explicitly. Old open tabs keep their old row ID.
    const row = { id: randomUUID(), contest: s.id, number, digest };
    if (existing) rows[rows.indexOf(existing)] = row;
    else rows.push(row);
    const token = key ?? createSecret();
    directory(join(this.root, 'reviewers'));
    save(this.reviewerPath(token), rows);
    return key ? { added: true } : { added: true, key: token };
  }
  forgetReview(key: string, id: string) {
    const rows = this.reviewer(key);
    const kept = rows.filter((row) => row.id !== id);
    if (kept.length === rows.length) throw new ReviewError(404);
    save(this.reviewerPath(key), kept);
    return { removed: true };
  }
  private savedInvitation(item: SavedReview, s: State) {
    const invite = s.invitations?.[item.number];
    if (!invite || digestSecret(invite.secret) !== item.digest) throw new ReviewError(410);
    return invite;
  }
  myReviews(key: string) {
    return this.listReviews(this.reviewer(key));
  }
  private listReviews(rows: SavedReview[]) {
    return {
      reviews: rows.map((item) => {
        const { id, contest } = item;
        const unavailable = { id, stage: 'unavailable' };
        if (!existsSync(join(this.root, contest, 'state.json'))) return unavailable;
        const dir = this.dir(contest);
        const s = current(dir);
        const title = s.draft.title;
        if (this.status(dir, s) === 'final') {
          const closed = s.closedReviews?.[item.digest];
          if (!closed) return unavailable;
          return {
            id,
            title,
            stage: 'submitted',
            total: closed.total,
            reviewed: closed.total,
            skipped: closed.skipped,
          };
        }
        try {
          const invite = this.savedInvitation(item, s);
          if (invite.expires <= Date.now()) return { id, stage: 'expired' };
          const { packet, ballot } = this.assignment(invite.secret);
          const total = packet.items.length;
          if (existsSync(ballot)) {
            const skipped = (json(ballot) as Ballot).items.filter((m) => m.scores === null).length;
            return { id, title, stage: 'submitted', total, reviewed: total, skipped };
          }
          const saved = readDraft(dir, invite);
          const reviewed = saved?.reviewed ?? 0;
          return {
            id,
            title,
            total,
            reviewed,
            expires: invite.expires,
            skipped: saved?.draft.marks.filter((m) => m.skipped).length ?? 0,
            stage: reviewed === total ? 'ready' : saved ? 'progress' : 'new',
          };
        } catch (error) {
          if (error instanceof ReviewError) return unavailable;
          throw error;
        }
      }),
    };
  }
  // Resolve the original invitation again on every read and write. A row ID grants no access.
  savedReview(key: string, id: string, action: string, input: unknown) {
    return this.readSavedReview(this.reviewer(key), id, action, input);
  }
  private readSavedReview(rows: SavedReview[], id: string, action: string, input: unknown) {
    const item = rows.find((row) => row.id === id);
    if (!item) throw new ReviewError(403);
    if (!existsSync(join(this.root, item.contest, 'state.json'))) throw new ReviewError(410);
    const invite = this.savedInvitation(item, current(this.dir(item.contest)));
    return this.review(invite.secret, action, input);
  }
  private assignment(secret: string) {
    const assignment = this.links.get(secret);
    if (!assignment) throw new ReviewError(403);
    const { id, number } = assignment;
    const dir = this.dir(id),
      s = current(dir);
    const invite = s.invitations?.[number];
    if (
      !invite ||
      invite.secret !== secret ||
      invite.expires <= Date.now() ||
      this.status(dir, s) !== 'review'
    )
      throw new ReviewError(410);
    const key = json(join(dir, 'round/review/private.judge-key.json')) as Key;
    const packet = key.packets[number - 1];
    if (!packet || packet.id !== invite.packet) throw new ReviewError(410);
    const ballot = join(dir, 'round/review/returned', packet.id + '.ballot.json');
    return { dir, s, number, invite, packet, ballot };
  }
  // Synchronous validation and commit share the organizer's mutation gate.
  // A juror supplies positions only. The server binds them to one issued packet.
  review(secret: string, action: string, input: unknown) {
    const { dir, s, number, invite, packet, ballot } = this.assignment(secret);
    if (existsSync(ballot)) return { submitted: true };
    const previous = readDraft(dir, invite);
    if (action === 'load')
      return {
        scenes: readPassages(dir, number, packet),
        draft: previous?.draft,
        revision: previous?.revision ?? 0,
      };
    if (this.busy) throw new ReviewError(503);
    const next = validateDraft(input, packet, previous);
    if (action === 'draft') {
      save(draftPath(dir, invite), next);
      return { revision: next.revision };
    }
    if (action !== 'submit') throw new ReviewError(404);
    importBallots(dir, [toBallot(next, packet)]);
    delete s.output;
    revision(dir, s);
    clearDraft(dir, invite);
    return { submitted: true };
  }
  cover(id: string) {
    const dir = this.dir(id),
      { cover } = current(dir);
    if (!cover) throw new ContestError('No custom cover.');
    return readFileSync(join(dir, cover.file));
  }
  async close() {
    this.active?.stop.abort();
    await this.active?.finished;
  }
  private async launch(dir: string, s: State) {
    if (this.active) throw new ContestError('A contest is already running.');
    const round = join(dir, 'round'),
      resume = hasRound(dir);
    const path = resume ? join(dir, 'manifest.json') : build(dir, s.draft);
    if (!resume) await planContest(path);
    const progress: Progress = initialProgress(s.draft);
    if (resume && existsSync(join(round, 'run.jsonl'))) {
      const old = await inspect(join(round, 'run.jsonl'));
      progress.done = old.successful_turns;
      progress.errors = old.failed_attempts;
      if (progress.experiment && existsSync(join(round, experimentFile))) {
        const extra = await inspect(join(round, experimentFile));
        progress.experiment.done = extra.successful_turns;
        progress.experiment.errors = extra.failed_attempts;
      }
      if (progress.challenge)
        for (const file of Object.values(challengeFiles)) {
          if (!existsSync(join(round, file))) continue;
          const oldRun = await inspect(join(round, file));
          progress.challenge.done += oldRun.successful_turns;
          progress.challenge.errors += oldRun.failed_attempts;
        }
    }
    const stop = new AbortController();
    const record = () => save(join(dir, 'progress.json'), progress);
    const onTurn = (row: Turn, mode?: 'experiment' | keyof typeof challengeFiles) => {
      const counts = mode === 'experiment' ? progress.experiment! : mode ? progress.challenge! : progress;
      const { model_id, scenario_id, turn, result } = row;
      progress.last = [
        mode
          ? model_id + (mode === 'experiment' ? ' (unscored)' : ' · Long Context Challenge · ' + mode)
          : model_id,
        scenario_id,
        'turn ' + turn,
        result.status === 'ok' ? 'OK' : result.error,
      ].join(' · ');
      if (result.status === 'ok') counts.done++;
      else counts.errors++;
      record();
    };
    if (s.intake) {
      this.forms.delete(s.intake);
      delete s.intake;
    }
    revision(dir, s);
    record();
    const finished = runContest(path, {
      out: round,
      resume,
      signal: stop.signal,
      onTurn,
      onExperimentTurn: (row) => onTurn(row, 'experiment'),
      onChallengeTurn: (row, window) => onTurn(row, window),
    })
      .then(({ summary, sheets }) => {
        progress.done = summary.successful_turns;
        if (!sheets)
          progress.error = stop.signal.aborted
            ? 'Paused. Resume to continue from the last saved turn.'
            : 'Some turns failed. Check the local model server and resume.';
      })
      .catch((e: unknown) => {
        progress.error = userError(e);
      })
      .finally(() => {
        this.active = undefined;
        delete progress.stopping;
        try {
          record();
        } catch {
          console.error('Could not save final progress. Check disk space and permissions.');
        }
      });
    this.active = { id: s.id, stop, progress, finished };
  }
  async command(input: unknown) {
    if (!input || typeof input !== 'object') throw new ContestError('Invalid request');
    const c = input as Command;
    if (this.busy) throw new ContestError('Another change is in progress. Try again.');
    this.busy = true;
    try {
      if (c.action === 'create' || c.action === 'copy') {
        if (typeof c.title !== 'string' || !c.title.trim() || c.title.length > 200)
          throw new ContestError('Enter a contest title.');
        const source = c.action === 'copy' ? this.dir(c.id) : undefined;
        if (source && current(source).version !== c.version)
          throw new ContestError('Reload before duplicating this contest.');
        const id = create(this.root, c.title.trim(), !source && c.sample === true);
        if (source) {
          const dir = this.dir(id),
            s = current(dir);
          const original = current(source);
          s.draft = { ...original.draft, title: c.title.trim() };
          if (original.cover) {
            s.cover = original.cover;
            cpSync(join(source, s.cover.file), join(dir, s.cover.file));
          }
          const { names } = setup(source, original.draft);
          const target = directory(join(dir, 'files'));
          for (const ref of Object.keys(names))
            for (const suffix of ['.asset', '.json']) {
              cpSync(join(source, 'files', ref + suffix), join(target, ref + suffix));
            }
          revision(dir, s);
        }
        return this.state(id);
      }
      const dir = this.dir(c.id),
        s = current(dir),
        stage = this.status(dir, s);
      if (c.version !== s.version)
        throw new ContestError('This contest changed in another tab. Reload before continuing.');
      if (c.action === 'save-page') {
        const page = readPage(c.page);
        if (c.title !== undefined && c.title !== s.draft.title) {
          if (stage !== 'draft') throw new ContestError('Contest titles are locked once a run begins.');
          if (typeof c.title !== 'string' || !c.title.trim() || c.title.length > 200)
            throw new ContestError('Enter a contest title.');
          s.draft.title = c.title.trim();
        }
        if (stage === 'draft' && typeof c.intakeEnabled !== 'boolean')
          throw new ContestError('Choose whether to accept submissions.');
        const oldCover = s.cover?.file;
        if (c.cover !== undefined) {
          if (!c.cover || typeof c.cover !== 'object' || (c.cover.reset === true && page.showCover))
            throw new ContestError('Check the contest cover.');
          setCover(dir, s, c.cover);
        }
        if (page.showCover && !s.cover) throw new ContestError('Choose a cover first.');
        const handle = s.page?.handle ?? randomUUID(),
          old = s.intake;
        s.page = { ...page, handle };
        if (stage === 'draft') {
          if (c.intakeEnabled) s.intake ??= createSecret();
          else delete s.intake;
        }
        saveWithCover(dir, s, oldCover);
        if (page.visible) this.pages.set(handle, s.id);
        else this.pages.delete(handle);
        if (old && !s.intake) this.forms.delete(old);
        if (s.intake) this.forms.set(s.intake, s.id);
        return this.state(s.id);
      }
      if (c.action === 'open-intake' && stage === 'draft') {
        if (intakePhase(true, s.page) === 'closed')
          throw new ContestError('The submission deadline has passed. Update it in Contest page.');
        if (!s.intake) {
          s.intake = createSecret();
          revision(dir, s);
          this.forms.set(s.intake, s.id);
        }
        return { secret: s.intake };
      }
      if (c.action === 'reset-receipt') {
        const row = s.submissions?.find((v) => v.entry === c.entry);
        if (!row) throw new ContestError('Unknown submission.');
        const secret = createSecret(),
          old = row.digest;
        row.digest = digestSecret(secret);
        revision(dir, s);
        this.receipts.delete(old);
        this.receipts.set(row.digest, s.id);
        return { secret };
      }
      if (c.action === 'close-intake' && stage === 'draft' && s.intake) {
        const secret = s.intake;
        delete s.intake;
        revision(dir, s);
        this.forms.delete(secret);
      } else if ((c.action === 'invite' || c.action === 'revoke') && stage === 'review') {
        const { key, sheets } = panel(dir);
        const number = c.number;
        if (!Number.isSafeInteger(number) || sheets[number - 1]?.ratings !== null)
          throw new ContestError('Choose an unsubmitted sheet.');
        const invitations = (s.invitations ??= {});
        const old = invitations[number];
        if (c.action === 'invite' && old && old.expires > Date.now())
          return { secret: old.secret, expires: old.expires };
        if (old) {
          this.links.delete(old.secret);
          clearDraft(dir, old);
          delete invitations[number];
        }
        if (c.action === 'invite') {
          const ticket = newInvitation(key.packets[number - 1]!);
          invitations[number] = ticket;
          revision(dir, s);
          this.links.set(ticket.secret, { id: s.id, number });
          return { secret: ticket.secret, expires: ticket.expires };
        }
        revision(dir, s);
      } else if (c.action === 'cover') {
        const oldCover = s.cover?.file;
        setCover(dir, s, c);
        saveWithCover(dir, s, oldCover);
      } else if (c.action === 'stop' && this.active?.id === c.id) {
        this.active.progress.stopping = true;
        this.active.stop.abort();
      } else if (c.action === 'save' && stage === 'draft') {
        const { template, expectations } = setup(dir, c.draft, c.expectations);
        if (
          c.expectations !== undefined ||
          c.draft.checks !== s.draft.checks ||
          !isDeepStrictEqual(s.draft.scenes, c.draft.scenes)
        ) {
          validateExpectations(expectations, template);
        }
        // A receipt must never follow an edited or recycled entry ID to another author's report.
        const removed: Submission[] = [];
        for (const row of s.submissions ?? []) {
          const next = c.draft.entries.find((e) => e.id === row.entry);
          if (!next) removed.push(row);
          else if (
            !isDeepStrictEqual(
              next,
              s.draft.entries.find((e) => e.id === row.entry),
            )
          )
            throw new ContestError(
              'Submitted entries are locked. Remove the entry and ask the author to resubmit.',
            );
        }
        if (s.submissions) s.submissions = s.submissions.filter((row) => !removed.includes(row));
        // Save the scene and its check file under the same optimistic version check.
        const draft = { ...c.draft };
        if (c.expectations === null) delete draft.checks;
        else if (c.expectations !== undefined) {
          const ref = s.draft.checks;
          if (ref && isDeepStrictEqual(json(join(dir, 'files', ref + '.asset')), c.expectations)) {
            draft.checks = ref;
          } else {
            const bytes = Buffer.from(JSON.stringify(c.expectations) + '\n');
            draft.checks = upload(dir, 'checks', 'checks.json', bytes);
          }
        }
        s.draft = draft;
        revision(dir, s);
        for (const row of removed) this.receipts.delete(row.digest);
      } else if (c.action === 'upload' && stage === 'draft') {
        if (typeof c.data !== 'string') throw new ContestError('Missing file content');
        return { ref: upload(dir, c.kind, c.name, Buffer.from(c.data, 'base64')) };
      } else if (c.action === 'plan' && stage === 'draft') {
        return await planContest(build(dir, s.draft));
      } else if (c.action === 'run' && (stage === 'draft' || stage === 'paused')) {
        await this.launch(dir, s);
      } else if (c.action === 'ballots' && stage === 'review') {
        importBallots(dir, c.ballots, c.replace);
        for (const invite of Object.values(s.invitations ?? {})) {
          if ((c.ballots as Ballot[]).some((b) => b.packet === invite.packet)) clearDraft(dir, invite);
        }
        delete s.output;
        revision(dir, s);
      } else if (c.action === 'finish' && stage === 'review') {
        if (typeof c.preview !== 'boolean') throw new ContestError('Choose preview or final results.');
        const folder = randomUUID();
        const { digest, ballots, key } = panel(dir);
        await finishContest(join(dir, 'round'), { out: join(dir, 'outputs', folder), preview: c.preview });
        s.output = { folder, digest, preview: c.preview };
        if (!c.preview) {
          s.output.finalizedAt = Date.now();
          // Retain only the final counts for dashboards that already saved this exact invitation.
          for (const [number, invite] of Object.entries(s.invitations ?? {})) {
            this.links.delete(invite.secret);
            const packet = key.packets[Number(number) - 1];
            if (invite.expires <= s.output.finalizedAt || packet?.id !== invite.packet) continue;
            const vote = ballots.find((b) => b.packet === invite.packet);
            if (!vote) continue;
            (s.closedReviews ??= {})[digestSecret(invite.secret)] = {
              total: packet.items.length,
              skipped: vote.items.filter((m) => m.scores === null).length,
            };
          }
          delete s.invitations;
        }
        revision(dir, s);
      } else throw new ContestError('This step is unavailable. Refresh to see the current round.');
      return this.state(c.id);
    } finally {
      this.busy = false;
    }
  }
  download(id: string, kind: string, n: string) {
    const dir = this.dir(id),
      s = current(dir);
    if (kind === 'checks' && n === '0' && s.draft.checks) {
      fileMeta(dir, s.draft.checks, 'checks');
      const value = json(join(dir, 'files', s.draft.checks + '.asset'));
      return { name: 'checks.json', data: Buffer.from(JSON.stringify(value, null, 2) + '\n') };
    }
    if (!reviewReady(dir)) throw new ContestError('Finish the run first.');
    const i = Number(n);
    if (kind === 'sheet' && Number.isSafeInteger(i) && i >= 1 && i <= s.draft.judges) {
      const name = 'sheet-' + String(i).padStart(3, '0') + '.judge.html';
      return { name, data: readFileSync(join(dir, 'round/review/sheets', name)) };
    }
    if (s.output && s.output.digest === panel(dir).digest) {
      const base = join(dir, 'outputs', s.output.folder);
      if (kind === 'report' && Number.isSafeInteger(i) && s.draft.entries[i]) {
        const name = s.draft.entries[i]!.id + '.report.html';
        return { name, data: readFileSync(join(base, 'reports', name)) };
      }
      if (kind === 'table' || kind === 'json') {
        const name = 'results.standings.' + (kind === 'table' ? 'html' : 'json');
        return { name, data: readFileSync(join(base, name)) };
      }
    }
    throw new ContestError('This file is unavailable.');
  }
}
