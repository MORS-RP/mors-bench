import type { Report } from '@mors-rp/bench-metrics';
import { criteria, criterionMean, validateJury, type Jury, type Scores } from '@mors-rp/bench-report/jury';
import { ContestError, type Plan } from './plan.js';

function checks(rows: Report['attempts']) {
  const outcomes = rows.flatMap((r) => (r.status === 'ok' ? r.checks : []));
  const technical = outcomes.filter((c) => c.severity !== 'warning');
  const diagnostics = outcomes.filter((c) => c.severity === 'warning');
  return {
    passed: technical.filter((c) => c.status === 'passed').length,
    known: technical.filter((c) => c.status !== 'unknown').length,
    planned: technical.length,
    diagnostics: {
      warnings: diagnostics.filter((c) => c.status === 'warning').length,
      known: diagnostics.filter((c) => c.status !== 'unknown').length,
      planned: diagnostics.length,
    },
  };
}
const rounded = (n: number) => Math.round((n + 1e-10) * 100) / 100;
export function summarize(items: Jury['items'], min: number) {
  const count = items.filter((i) => i.votes.length).length;
  const missing = items.filter((i) => i.votes.length < min).length;
  const scores = count
    ? (Object.fromEntries(criteria.map((k) => [k, criterionMean(items, k)!])) as Scores)
    : null;
  const score = scores ? rounded(criteria.reduce((n, k) => n + scores[k], 0) / criteria.length) : null;
  if (scores) for (const k of criteria) scores[k] = rounded(scores[k]);
  return {
    score,
    scores,
    reviewed: count,
    replies: items.length,
    below_minimum: missing,
    ratings: items.reduce((sum, i) => sum + i.votes.length, 0),
  };
}

export function standings(plan: Plan, metrics: Report, feedback: Jury | undefined, preview: boolean) {
  const jury = validateJury(metrics, feedback);
  const items = new Map(jury?.items.map((i) => [i.line, i]));
  const replies = metrics.attempts.filter((a) => a.status === 'ok');
  if (metrics.summary.successful_turns !== metrics.summary.turns || replies.length !== metrics.summary.turns)
    throw new ContestError('Incomplete run. Resume before judging.');
  if (jury && (jury.assigned !== plan.judges || replies.length !== items.size))
    throw new ContestError('The jury must cover every reply in this contest');
  const received = jury?.received ?? 0;
  if (!preview && received !== plan.judges)
    throw new ContestError(
      `Received ${received} of ${plan.judges} ballots. Use --preview for provisional reports.`,
    );
  const entries = plan.participants.map(({ id, title, scenarios }) => {
    const ids = new Set(scenarios);
    const rows = replies.filter((a) => ids.has(a.scenario_id));
    const perReply = rows.map(({ line }) => items.get(line) ?? { line, votes: [] });
    const models = plan.suite.models.map((m) => ({
      model: m.id,
      technical: checks(rows.filter((a) => a.model_id === m.id)),
      ...summarize(
        perReply.filter((_, i) => rows[i]!.model_id === m.id),
        plan.minReviews,
      ),
    }));
    const result = summarize(perReply, plan.minReviews);
    if (!preview && result.below_minimum)
      throw new ContestError(
        `${id} has ${result.below_minimum} replies below the review minimum. Use --preview to inspect gaps.`,
      );
    return { id, title, rank: null as number | null, ...result, models, technical: checks(rows) };
  });
  // Only award places on complete data. Use the same two decimals that authors can see.
  if (!preview) {
    entries.sort((a, b) => b.score! - a.score!);
    entries.forEach((row, i) => {
      const previous = entries[i - 1];
      row.rank = previous && previous.score === row.score ? previous.rank : i + 1;
    });
  }
  return {
    format: 'mors.bench.standings',
    version: '0.1',
    title: plan.title,
    stage: preview ? 'preview' : 'final',
    scoring: 'equal-replies-equal-criteria',
    judges: plan.judges,
    received,
    min_reviews: plan.minReviews,
    models: plan.suite.models.map((m) => m.id),
    entries,
  };
}
export type Standings = ReturnType<typeof standings>;
