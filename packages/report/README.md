# @mors-rp/bench-report

Generate an English-language Creator Lab report for an author. Each file opens directly in a browser and works offline. The HTML includes the charts, a local font, MORS artwork, filters and print styles. No server, API key or model is needed for reporting.

## Install from npm

Use Node.js 22 or newer and an approved release. In your own project, run

```sh
npm install @mors-rp/bench-report@0.6.0
npx mors-bench-report --help
```

The repository examples below use workspace scripts. With an installed copy, replace `npm run report --` with `npx mors-bench-report` and supply paths to your own files.

## One report

Use Node.js 22+ at the repository root. After `npm ci` and `npm run build`, create a journal with the [lighthouse walkthrough](../runner/README.md#run-a-mors-scene). You can use either the original journal or a previously saved [Metrics](../metrics/README.md) file.

```sh
npm run report -- runs/keeper.jsonl \
  --expect packages/metrics/examples/keeper.json \
  --title "The Lighthouse Keeper" --author "MORS Bench" \
  --out runs/keeper.report.html

npm run report -- runs/keeper.metrics.json \
  --title "The Lighthouse Keeper" --scenario missed-ferry \
  --out runs/selected.report.html
```

The installed command is `mors-bench-report`. Input ending in `.json` is read as Metrics 0.1. For a journal, `--expect` applies optional turn checks through Metrics before rendering. Saved Metrics already has its check results. To change the checks, use the original journal. The title defaults to the suite id or the selected scenario ids. Omit `--author` for anonymous review. Omit `--scenario` to include all scenarios, or repeat it to select several.

## One file per participant

Give each submission a separate scenario id in Runner. Assign scenarios explicitly in a JSON array, following the [sample manifest](examples/participants.json).

```json
[
  { "id": "entry-01", "author": "Lina", "title": "Old Harbor", "scenarios": ["port-day", "port-night"] },
  { "id": "entry-02", "author": "Mira", "title": "North Wind", "scenarios": ["wind"] }
]
```

```sh
npm run report -- runs/contest.metrics.json --participants runs/participants.json --out runs/reports
```

Use a new directory. Each participant gets `<id>.report.html`. Filenames use unique ASCII ids. Author and title are optional. The generator validates the complete selection before writing and refuses duplicate file ids, empty selections and unknown scenarios. Only the selected scenarios contribute attempts, recommendations, charts, check counts and totals. All model profiles for these scenarios remain visible. Review the manifest before sharing. A scenario assigned to two participants appears in both files.

## Add human reviews

Use [Creator Lab Judge](../judge/README.md) to create the sheets and collect returned ballots. Supply the collected file to either report command.

```sh
npm run report -- runs/contest.jsonl --jury runs/contest.jury.json \
  --participants runs/participants.json --out runs/reports-with-jury
```

The optional third argument of `renderReport` and `renderBatch` accepts the parsed jury object. Use the same Runner journal or Metrics generated from it by version 0.3.1 or later. Each author sees the scores and plain-text comments for their selected scenarios only. The report shows response counts, skips and the number of returned sheets. Each rated reply has equal weight per criterion. Follow a comment link to inspect the corresponding turn. Review the comments before sharing, since a juror may have quoted the dialogue or included identifying details.

## Reading the report

- Switch the trend between prompt tokens, completion tokens and response time. Hover or focus a turn to see values. Each point averages available successful replies at that turn number for a model across selected scenarios and seeds. Different scenarios can have different lengths. Tokenizers and model settings can differ between profiles.
- Engine context composition sums estimated units across MORS replies. With plain journals the ring uses provider counts on replies where both counts are available. The comparison table uses the nearest-rank p50 and peak prompt use relative to the configured context after reserving the reply allowance.
- Counts of checks include only known outcomes in their denominators. Missing replies and unknown checks are reported separately. An activated entry may never reach the prompt. Preserved state across turns can still be wrong for the story. The breakdown separates expected state from carry-over.
- Recommendations use [deterministic rules](src/findings.ts). Links open the first matching attempt per model. The review section filters by model, scenario and attention status. Expand a row for its check results, token usage and journal line. Failed attempts remain visible after a successful retry. Artistic quality, paraphrases and characterization need human review.
- Print or save as PDF from the browser. Printing shows the selected chart and the complete list of attempts, including those hidden by on-screen filters.

## Privacy and API

The CLI creates private files with mode 0600 and new directories with mode 0700 where supported. Existing outputs are never replaced. Reports contain metadata including author, title, model and scenario ids, entry references, state variable names, seeds, line numbers and measurements. Keep identifiers suitable for sharing. By default the report omits prompts, transcripts, expected phrases, state values, raw Traces and server addresses. For private delivery, pass `await readReplies(journalPath)` as the fourth argument to `renderReport` or fifth to `renderBatch`. It must match the run digest. Each selected successful turn then includes its stored model reply as escaped text. To also show the user message immediately above that reply, use `await readReplies(journalPath, { includeRequests: true })`. Both messages come from the same successful attempt. The user message is the stored MORS text when available, otherwise the scripted user line. This reveals the selected player lines to their recipient. The model's system prompt and raw Trace stay private. A model can repeat details from the prompt, so review the output before sharing. The generator never distributes reports. Check a file before sending it to the intended author.

```js
import { analyze } from '@mors-rp/bench-metrics'
import { renderReport, renderBatch } from '@mors-rp/bench-report'

const metrics = await analyze('runs/keeper.jsonl')
const html = renderReport(metrics, { author: 'MORS Bench', title: 'The Lighthouse Keeper' })
const files = renderBatch(metrics, [{ id: 'keeper', scenarios: ['missed-ferry'] }])
// Each item has a filename and an HTML string.
```

Reports, jury sheets and standings share the MORS coastal artwork and [Nunito](assets/OFL.txt) under the SIL Open Font License 1.1. Each document includes the font notice and works offline. An embedding site can supply its own presentation in the marked theme and logo regions. Existing HTML files retain the design they were generated with.

### Technical checks and warnings

The technical pass rate excludes diagnostics, unknowns and missing turns. Each model shows its warning count separately. Filter turns by technical errors or warnings. A turn with both appears in both filters. Direct speech is labeled in the evidence. The optional reply view uses the stored reply after MORS processing.

## Private context comparison

Contest can pass a final `{ metrics, replies? }` argument to `renderReport` or `renderBatch`. Use an extra run of one scored profile with a larger context and the same suite, scenario IDs, seeds and output limit. If dialogue is enabled, read evidence from each respective journal with identical visibility settings. Each recipient sees only their own matched turns. Experimental results stay separate from the scored overview, jury feedback and technical totals. The report shows any missing comparisons and the number of replies whose exact text changed.

### Private Long Context Challenge

When a contest includes a separate long scene, the **Long Context** link opens the two unscored runs. The first observed history trim is shown per seed, alongside memory hits, token usage and warnings. Open a memory checkpoint to see its turn. The report shows only complete pairs for this entry. Both windows follow the same dialogue privacy setting as the main report. The main overview and jury feedback continue to use only the scored journals.

The programmatic `ContextComparison` input accepts `challenge.baseline` and `challenge.larger`. Each contains separate Metrics and, when enabled, evidence from that journal. Each entry’s long scene keeps the scenario ID of its first scored scene. Both windows must use the corresponding profile, limits and matching long scene plans.
