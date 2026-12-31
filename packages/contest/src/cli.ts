#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { RunnerError } from '@mors-rp/bench-runner';
import { MetricsError } from '@mors-rp/bench-metrics';
import { JudgeError } from '@mors-rp/bench-judge';
import { ReportError } from '@mors-rp/bench-report';
import { planContest, runContest, finishContest, ContestError } from './contest.js';

const help = `Usage: mors-bench-contest plan MANIFEST.json
       mors-bench-contest run MANIFEST.json --out ROUND [--resume]
       mors-bench-contest finish ROUND --out NEW_DIR [--preview]
Give each juror one HTML from ROUND/review/sheets. Put completed .ballot.json files in ROUND/review/returned.
Keep the journal, organizer key and individual reports private.
`;
async function main() {
  const {
    positionals: [cmd, path, ...other],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      resume: { type: 'boolean' },
      preview: { type: 'boolean' },
    },
  });
  if (v.help) {
    process.stdout.write(help);
    return;
  }
  if (!path || other.length || v.out === '') throw new ContestError(help);
  const output = (result: unknown) => console.log(JSON.stringify(result, null, 2));
  if (cmd === 'plan' && !v.out && !v.resume && !v.preview) return output(await planContest(path));
  if (cmd === 'finish' && v.out && !v.resume)
    return output(await finishContest(path, { out: v.out, preview: !!v.preview }));
  if (cmd !== 'run' || !v.out || v.preview) throw new ContestError(help);
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const result = await runContest(path, {
      out: v.out,
      resume: !!v.resume,
      signal: abort.signal,
      onChallengeTurn: ({ model_id, scenario_id, seed, turn, result }, window) =>
        console.error('Long Context Challenge', window, model_id, scenario_id, seed, turn, result.status),
      onExperimentTurn: ({ model_id, scenario_id, seed, turn, result }) =>
        console.error('Unscored context experiment', model_id, scenario_id, seed, turn, result.status),
      onTurn: ({ model_id, scenario_id, seed, turn, result }) =>
        console.error(model_id, scenario_id, seed, turn, result.status === 'ok' ? 'ok' : result.error),
    });
    output(result);
    if (!result.sheets) {
      console.error('Incomplete run. Use --resume with the same manifest and round directory.');
      process.exitCode = abort.signal.aborted ? 130 : 1;
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
main().catch((e) => {
  console.error(
    e instanceof ContestError ||
      e instanceof JudgeError ||
      e instanceof MetricsError ||
      e instanceof ReportError ||
      e instanceof RunnerError
      ? e.message
      : e.code === 'EEXIST'
        ? 'Output exists or round is locked. Choose a new path or resume an interrupted run.'
        : e.code?.startsWith('ERR_PARSE_ARGS')
          ? help
          : e instanceof SyntaxError
            ? 'Invalid JSON input.'
            : 'Check input files, permissions and the round directory.',
  );
  process.exitCode = 1;
});
