# @mors-rp/bench-judge

Creator Lab Judge lets a human panel review the writing in a [Runner](../runner/README.md) journal. Use [web reviews in Creator Lab Organizer](../contest/README.md#web-reviews) to issue personal links, save drafts on the contest server and receive finished ballots automatically. The CLI workflow below produces standalone English HTML sheets. Those files work offline and only export local JSON files.

## Install from npm

Use Node.js 22 or newer and an approved release. In your own project, run

```sh
npm install @mors-rp/bench-judge@0.9.0
npx mors-bench-judge --help
```

The repository examples below use workspace scripts. With an installed copy, replace `npm run judge --` with `npx mors-bench-judge` and supply paths to your own files.

## Review with a personal link

For several contests, choose **Save to My reviews** on a web sheet and confirm **Add review**. [My reviews](../contest/README.md#my-reviews) also accepts existing invitations. **Continue review** restores a partially rated reply or takes you to the next unfinished one. Save the private dashboard link before signing out. Anyone with it can review and submit on your behalf.

Open the full invitation in a modern browser. Keep the link private. It grants access to the assigned dialogue and any saved draft. Judge only the current reply, using earlier turns for context. Rate all four criteria or skip. Leave optional feedback without identifying details. Wait for **Draft saved** before switching devices and use one tab at a time. Reopen the link to resume.

Choose **Submit review** when all replies are rated or skipped. Confirm once and wait for **Review received**. This sends your final ratings directly to the organizer and locks the sheet. No manual upload is needed. If saving fails, keep the page open, reconnect and retry. A submitted review counts once.

## Prepare a round

Use Node.js 22+ at the repository root after `npm ci` and `npm run build`. Keep a fixed copy of the journal for the entire round. Judge needs the original JSONL because Metrics omits the dialogue.

```sh
npm run judge -- prepare runs/keeper.jsonl --judges 2 --out runs/round
```

The installed command is `mors-bench-judge`. The output directory must be new. The default is one juror. Repeat `--scenario ID` to select a subset. Each sheet includes every successful reply in that selection, including empty replies. Failed attempts are excluded. For a fair comparison, inspect run completion and missing attempts before assigning the round.

- **Give each juror one distinct file** from `runs/round/sheets/`. Keep a private record of who received each one.
- **Keep `runs/round/private.judge-key.json` private.** It maps random sheet and response identifiers to journal lines. Keep it with the original journal. Starting a new round creates different identifiers.
- A dialogue groups one model profile, scenario and seed. Judge shuffles dialogues, rotates the starting position across jurors and keeps turns in order. The sheet includes only the recorded player and character text, using the stored post-processing result for MORS. Initial messages, prompts, Traces, model identifiers, scenario names, seeds and author metadata are omitted.
- **Read the sheets before sending.** Text may still identify a work, model or person. A juror can inspect all dialogue in their file. Only share material they are permitted to read. Anyone with a sheet can submit its ballot. Arrange a trusted return channel.

## Review a sheet

Open the HTML in a browser with JavaScript enabled. Read the current exchange, expanding earlier turns as needed. Score the current reply independently on four criteria from 1 (disrupts the scene) to 5 (particularly successful).

| Criterion | What to look for |
| --- | --- |
| Character voice | Does the character have a recognizable way of speaking and acting? |
| Prose | Does the writing sound natural and use vivid, precise details? |
| Continuity | Does the reply follow the player's cue and the events so far? |
| Player agency | Can the player still decide how to act and feel? |

Add an optional comment for the author. Mention a specific choice and its effect. Avoid signatures, private details and guesses about identities. Skip a reply if you recognize the work or cannot assess it. You can revisit any answer. A skipped answer contributes neither scores nor comments.

The browser tries to save progress locally. On a shared computer, drafts may be visible to others. Download a `*.draft.json` backup before closing or switching browsers and restore it in the same sheet. Once every answer has all four scores or an explicit skip, choose **Download ballot** and return just the `*.ballot.json` file. It contains random identifiers, marks and comments. It omits the dialogue.

## Collect and report

Put returned ballots in `runs/returned/`. Use a separate directory for each round.

```sh
npm run judge -- collect --key runs/round/private.judge-key.json \
  runs/returned/*.ballot.json --out runs/keeper.jury.json

npm run report -- runs/keeper.jsonl --jury runs/keeper.jury.json \
  --title "The Lighthouse Keeper" --out runs/keeper.reviewed.report.html
```

You can collect a subset of issued sheets. Include all returned ballots together each time and use a new output path. Judge rejects duplicate, incomplete or foreign ballots, invalid scores and comments over 1,500 characters. A draft cannot be collected. The result retains line numbers and votes with comments, removes sheet identifiers and randomizes vote order for each reply. Keep it private. Files use mode 0600 and new directories 0700 where supported.

Report checks the run digest against the journal or saved Metrics. Rebuild older Metrics from the original journal to add reviews. This check helps catch accidental file mix-ups. It does not authenticate jurors or protect against deliberate editing.

For each criterion Report averages scores per reply, then averages those means across rated replies. For example, marks of 2 and 4 for one reply and 5 for another give 4. A skip never counts as zero. Human reviews remain separate from technical checks. Use `--participants` to [build one report per author](../report/README.md#one-file-per-participant). Review the files and comments before sharing.

## JavaScript API

```js
import { prepare, collect } from '@mors-rp/bench-judge'
import { analyze } from '@mors-rp/bench-metrics'
import { renderReport } from '@mors-rp/bench-report'

const path = 'runs/keeper.jsonl'
const { key, sheets } = await prepare(path, { judges: 2 })
// Save the key privately. Each sheet has a filename and html.
// After collecting the parsed ballots for these sheets:
async function reviewedReport(ballots) {
  const jury = collect(key, ballots)
  return renderReport(await analyze(path), { title: 'The Lighthouse Keeper' }, jury)
}
```
