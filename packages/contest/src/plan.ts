import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Ajv } from 'ajv';
import { parseSuite, type Suite, type MorsConfig, validateSuite } from '@mors-rp/bench-runner';
import { validateExpectations, type Expectations } from '@mors-rp/bench-metrics';

export class ContestError extends Error {}
type Entry = {
  id: string;
  title: string;
  author?: string;
  mors: Partial<Pick<MorsConfig, 'preset' | 'card' | 'lorebooks'>>;
};
export type Challenge = { id: string; turns: string[]; checks: Expectations['checks'] };
export type ContextExperiment = { model_id: string; context_tokens: number; challenge?: Challenge };
interface Manifest {
  context_experiment?: ContextExperiment;
  format: 'mors.bench.contest';
  version: '0.1';
  title: string;
  suite: string;
  expectations?: string;
  judges: number;
  min_reviews?: number;
  include_replies?: boolean;
  include_requests?: boolean;
  entries: Entry[];
}
const valid = new Ajv({ ownProperties: true }).compile<Manifest>(
  JSON.parse(readFileSync(new URL('../schemas/contest.schema.json', import.meta.url), 'utf8')),
);
export function json(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}
function validate(input: unknown) {
  if (!valid(input)) {
    const e = valid.errors![0]!;
    throw new ContestError('Invalid contest manifest at ' + (e.instancePath || '/') + ' · ' + e.message);
  }
  if (input.include_requests && !input.include_replies)
    throw new ContestError('User requests require model replies in private reports');
  if ((input.min_reviews ?? 1) > input.judges) throw new ContestError('min_reviews exceeds the panel size');
  if (new Set(input.entries.map((e) => e.id.toLowerCase())).size !== input.entries.length)
    throw new ContestError('Duplicate entry ID');
  return input;
}
function assets(config: Partial<MorsConfig>, dir: string) {
  return {
    ...config,
    ...(config.preset && { preset: resolve(dir, config.preset) }),
    ...(config.card && { card: resolve(dir, config.card) }),
    ...(config.lorebooks && {
      lorebooks: config.lorebooks.map((b) => ({ ...b, path: resolve(dir, b.path) })),
    }),
  };
}

export interface Snapshot {
  dir: string;
  manifest: Manifest;
  template: Suite;
  expectations?: Expectations;
}
export function readSnapshot(path: string): Snapshot {
  const dir = dirname(resolve(path));
  const manifest = validate(json(path));
  const template = parseSuite(json(resolve(dir, manifest.suite)));
  const expectations = manifest.expectations ? json(resolve(dir, manifest.expectations)) : undefined;
  return {
    dir,
    manifest,
    template,
    ...(expectations !== undefined && { expectations: expectations as Expectations }),
  };
}

// A separate journal lets the same model ID keep its own history at each window.
// Only Ollama exposes a per-request context window to the runner.
export function experimentSuite(suite: Suite, settings?: ContextExperiment) {
  if (!settings) return;
  const model = suite.models.find((m) => m.id === settings.model_id);
  if (!model || model.api !== 'ollama.chat' || !model.context_tokens)
    throw new ContestError('Choose an Ollama profile with a fixed context for the experiment.');
  if (settings.context_tokens <= model.context_tokens)
    throw new ContestError('Experimental context must exceed the scored context.');
  return parseSuite({ ...suite, models: [{ ...model, context_tokens: settings.context_tokens }] });
}

// Only the script and checks are configurable. The first scene supplies the
// participant's MORS assets, never its conversation or initial messages.
export function validateChallenge(template: Suite, script: Challenge) {
  const { id, turns, checks } = script;
  const scene = template.scenarios[0]!;
  const suite = parseSuite({
    ...template,
    id,
    scenarios: [{ id, turns, ...(scene.mors && { mors: scene.mors }) }],
  });
  const expectations: Expectations = {
    format: 'mors.bench.expectations',
    version: '0.1',
    suite_id: id,
    checks,
  };
  validateExpectations(expectations, suite);
  return expectations;
}

function challengePlan(suite: Suite, settings: ContextExperiment, first: string[]) {
  const script = settings.challenge!;
  const checks = validateChallenge(suite, script);
  const scopes = new Set(first);
  // Preserve the entry's first scenario key across journals for asset checks
  // and recipient selection. Each window runs in a fresh suite.
  const baseline = parseSuite({
    ...suite,
    id: script.id,
    models: [suite.models.find((m) => m.id === settings.model_id)!],
    scenarios: suite.scenarios
      .filter((s) => scopes.has(s.id))
      .map(({ id, mors }) => ({
        id,
        mors,
        turns: script.turns,
      })),
  });
  const expanded: Expectations = {
    ...checks,
    checks: first.flatMap((id) => checks.checks.map((c) => ({ ...c, scenario_id: id }))),
  };
  validateExpectations(expanded, baseline);
  return { baseline, larger: experimentSuite(baseline, settings)!, checks: expanded };
}

// Derive the roster from one template. Entry assets can never override turns, seeds or model settings.
export function expand(snapshot: Snapshot) {
  const { dir, expectations } = snapshot;
  const manifest = validate(snapshot.manifest);
  const template = parseSuite(snapshot.template);
  const base = dirname(resolve(dir, manifest.suite));
  const participants = manifest.entries.map(({ mors, ...entry }, i) => ({
    ...entry,
    scenarios: template.scenarios.map((_, j) => 'entry-' + (i + 1) + '.scene-' + (j + 1)),
  }));
  const suite = parseSuite({
    ...template,
    scenarios: manifest.entries.flatMap((entry, i) =>
      template.scenarios.map((s, j) => ({
        ...s,
        id: participants[i]!.scenarios[j]!,
        mors: { ...assets(s.mors ?? {}, base), ...assets(entry.mors, dir) },
      })),
    ),
  });
  // Expectations use template scenario IDs and apply to every entry, including presets supplied by entries.
  validateExpectations(expectations, {
    ...template,
    scenarios: template.scenarios.map((s, i) => ({ ...s, mors: suite.scenarios[i]!.mors! })),
  });
  const checks: Expectations | undefined = expectations && {
    ...expectations,
    checks: participants.flatMap((p) =>
      expectations.checks.map((c) => ({
        ...c,
        scenario_id: p.scenarios[template.scenarios.findIndex((s) => s.id === c.scenario_id)]!,
      })),
    ),
  };
  return {
    suite,
    participants,
    experiment: experimentSuite(suite, manifest.context_experiment),
    challenge: manifest.context_experiment?.challenge
      ? challengePlan(
          suite,
          manifest.context_experiment,
          participants.map((p) => p.scenarios[0]!),
        )
      : undefined,
    checks,
    judges: manifest.judges,
    includeReplies: manifest.include_replies === true,
    includeRequests: manifest.include_requests === true,
    minReviews: manifest.min_reviews ?? 1,
    title: manifest.title,
  };
}
export type Plan = ReturnType<typeof expand>;
export async function planContest(path: string) {
  const { suite, participants, judges, minReviews, experiment, challenge } = expand(readSnapshot(path));
  const counts = await validateSuite(suite);
  const windows = challenge && {
    baseline: await validateSuite(challenge.baseline),
    larger: await validateSuite(challenge.larger),
  };
  return {
    ...counts,
    entries: participants.length,
    models: suite.models.length,
    judges,
    min_reviews: minReviews,
    replies_per_sheet: counts.turns,
    ...(windows &&
      challenge && {
        challenge: {
          id: challenge.baseline.id,
          model_id: challenge.baseline.models[0]!.id,
          contexts: [challenge.baseline, challenge.larger].map((s) => s.models[0]!.context_tokens!),
          turns: windows.baseline.turns + windows.larger.turns,
          conversations: windows.baseline.conversations + windows.larger.conversations,
        },
      }),
    ...(experiment && {
      experiment: {
        model_id: experiment.models[0]!.id,
        context_tokens: experiment.models[0]!.context_tokens!,
        ...(await validateSuite(experiment)),
      },
    }),
  };
}
