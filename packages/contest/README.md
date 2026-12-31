# @mors-rp/bench-contest

Creator Lab Contest runs the same scenes for every entry, prepares blind English review sheets and builds offline standings and one private report per entry. A human panel scores the writing. Models run locally through [Runner](../runner/README.md).

## Install from npm

Use Node.js 22 or newer and an approved release. In your own project, run

```sh
npm install @mors-rp/bench-contest@0.18.0
npx mors-bench-contest --help
npx mors-creator-lab --open
```

The organizer includes Runner, Metrics, Report and Judge. It starts locally and stores contests in the current working directory under `runs/organizer`. Choose a private, persistent directory or pass `--dir`. Use `npx mors-creator-lab --setup-key` only when connecting an authenticated host. It preserves any existing key and exits before starting a server.

The repository examples below use workspace scripts. With an installed copy, replace `npm run contest --` with `npx mors-bench-contest` and supply paths to your own files.

## Local organizer

From the repository root, install once with Node.js 22+ and `npm ci`, then `npm run build`. Start the organizer with `npm run lab -- --open`. The installed package also provides `mors-creator-lab --open`. On Linux, run `npm run lab:launcher` once from this checkout to add **MORS Creator Lab** to your own applications menu. The shortcut uses this build and starts the server on demand. Opening it again brings up the existing server.

The organizer listens on [127.0.0.1:8754](http://127.0.0.1:8754/) by default. Keep it on a trusted computer. Closing a tab leaves the server and any active run running. Use **Pause run** before shutting down. Start only one server per workspace. Use `--dir` to choose another folder or `--port` to change the port.

To use the standalone organizer on a computer configured for site accounts, open **MORS Creator Lab** from the desktop shortcut or use `npm run lab -- --open`. A plain browser link cannot unlock organizer data. The local launcher uses the OS user's connection key to mint a single-use link that expires after one minute. The tab keeps its private session for up to 12 hours or until the server restarts. Close the tab when finished, especially on shared computers. A site sign-out does not close an independent desktop session. A linked workspace needs its original key even after a restart. Standalone workspaces without a configured connection key still use the original single-owner loopback mode.

1. Use **The Last Ferry** to try two sample cards, or choose **New contest** for a blank draft. The top menu switches contests. **Change cover** accepts PNG, JPEG or WebP up to 16 MiB. Adjust zoom and position, then select **Save cover**. **Restore default cover** brings back the standard artwork. Each contest has its own local copy. Updating a cover at any stage leaves runs, blind sheets, standings and reports unchanged.
2. In **Entries**, upload JSON or PNG character cards, MORS presets and MORS lorebooks. In **Scenes**, edit the scripted player turns and shared files. A neutral preset is provided when no preset is selected. An entry overrides the shared files of the same type. Use **Add check** or **Edit checks** under a turn to edit what Metrics will evaluate.
3. In **Models**, select installed Ollama models or add a loopback Ollama or OpenAI-compatible server manually. Check that the selected backend runs locally. A local proxy may forward prompts elsewhere. In **Contest settings**, choose seeds, player name, panel size and rating minimum.
4. **Review & run** validates the files and shows the workload. **Start run** freezes the test plan. The **Run** tab shows progress and allows pausing and resuming. Use **Duplicate as draft** for a fresh round with the same inputs and cover. Scores and generated dialogue stay with the original.
5. In **Jury**, [create one private link per juror](#web-reviews). As an offline fallback, download one HTML sheet per juror and import each returned `*.ballot.json`. **Replace** accepts a corrected ballot for that same sheet before finalization.
6. In **Reports**, generate a preview to find missing ratings. Changed ballots invalidate the preview. Finalizing locks the results. Open or download the standings and each author's personal HTML report separately.

The private workspace defaults to `runs/organizer/` under the launch directory. It contains uploaded file copies, covers, model outputs, traces, keys, votes and generated files. Removing a draft entry detaches its files from the plan. Copies may still be on disk. Keep the entire workspace private and back it up together. The organizer manages its own contests independently of existing CLI round directories.

### Checks in Scenes

In a draft, add as many checks as needed under each player turn, then choose **Save scene**. Editing a scene ID or deleting an earlier turn keeps the remaining checks with their messages. Removing a turn also removes its checks. After a run starts, use **Duplicate as draft** to change the plan.

- **Exact answer** checks the entire reply. **Contains any** accepts one whole phrase from a list of alternatives, one per line.
- **Occurrence count**, **Word count** and **Line count** take inclusive minimum and maximum values. Set both to the same value to require an exact count. Empty lines are skipped.
- **Memory recall** accepts a fact or identifier, including English spoken forms of numbers. **Cross-turn repetition** flags consecutive words copied from earlier replies in the same dialogue, starting on turn two. Use these as clues for human review.
- **Reply contains** and **Reply excludes** match phrases while ignoring case and normalizing whitespace.
- **Lore delivered** and **Lore absent** refer to a lorebook entry. Choose an entry from the shared files or enter a custom `binding/entry`. A missing trace or unknown reference produces an unknown result.
- **State after reply** compares a variable with a typed value. Select a shared variable or enter `chat.name` or `state.namespace.name`. Choose Number, Text, Boolean or JSON to distinguish `false` from `"false"`.

Checks run for every entry, model and seed. Personal reports show the outcomes separately from jury scores. **Export JSON** downloads the entire contest's `mors.bench.expectations` version `0.1` file. **Import JSON** replaces all checks after validation. Group checks by scene ID and one-based turn number in a single record for each pair. A failed import keeps the saved checks intact. Use **Clear all checks** to remove them from a draft.

## All contests

Open [All contests](http://127.0.0.1:8756/contests) on the same computer or follow **All contests** in the organizer or on a contest page. The root of the participant server also opens the directory. It uses the configured participant port.

- **Active** includes open submissions, closed rounds awaiting runs, running or paused rounds and blind review. Contests accepting entries appear first, with the nearest deadlines at the top. **Submit entry** opens the correct form directly. **Details** opens the rules.
- **Upcoming** lists future openings in date order. **View contest** opens the full schedule and rules. The organizer must enable the form for automatic opening.
- **Completed** links directly to the winners and full standings with **View results**. A results estimate alone never puts a contest here. New finalizations record the actual time. Earlier rounds without that timestamp still show their standings.

Search matches contest titles and short descriptions. Counts follow the search. Status filters have their own links, such as [Upcoming](http://127.0.0.1:8756/contests#upcoming). Times use the visitor’s time zone. Listings update automatically, including when a submission window opens or closes.

In **Contest page → Page visibility**, choose **Listed in All contests**, **Direct link only** or **Hidden**. Previously visible pages appear in the directory by default. Direct links still work for unlisted pages. Hiding a page removes both the listing and the page. These visibility settings are separate from the direct submission form. The directory uses only the public page ID, title, description excerpt, status, dates and optional shared cover. It never includes individual entries, scores, author details, invitations or private report links.

## Contest page

1. Select **Contest page** in the organizer. Write a description and enter one rule per line. Pages start hidden. Choose **Listed in All contests** or **Direct link only** when ready. The default artwork changes with the contest phase. Upcoming contests use the glasshouse, active contests use the opera house and completed contests use the orrery. You can show the current contest cover on the page and its directory card instead. Replacing the image makes the new cover private until you select it again.
2. Set an optional opening time, submission deadline and expected results date in the organizer's time zone. Visitors see these times in their own time zone. In a draft, check **Accept entries during the submission window** to enable the form. A blank opening time means immediately and a blank deadline means no time limit.
3. Choose **Save page** and **View page**. Use **Copy link** to copy the local address. The same link works through submissions, judging and the announcement. It lives on the participant server at `http://127.0.0.1:8756/contest/<page-id>` by default. It is only accessible on this computer.
4. While submissions are open, visitors can choose **Submit your entry** to use the [participant portal](#participant-portal). The server checks the schedule on both the page and direct form links. It accepts entries from the opening time up to, but excluding, the deadline. Hiding the page leaves direct form links subject to the same schedule. Use **Close form** to invalidate the direct link. Starting a run locks submissions, even if you later change the dates.
5. Finalize the results in **Reports**. The expected date is an estimate. Only finalization reveals the winners and full standings. An open page refreshes automatically. All entries in the first three places receive medals, including ties. The table shows each title, rank, four criterion averages and overall score. Keep personal details out of titles, page text and artwork. The page omits author fields, juror details, comments, dialogue and private reports.

The page link survives restarts and hiding and showing the page again. Duplicating a contest creates a draft without a page or submission links. You can add a page to a contest that has already finished.

## Creator Lab profile

[My profile](http://127.0.0.1:8756/profile) links to your private entry and review dashboards. Save the private dashboard links if you need to open them in another browser. A host site may additionally connect its own authenticated accounts to the same workspace.

### Optional host integration

The default desktop workflow needs no site account. A host server can integrate with the loopback participant service over the signed `POST /api/profile` bridge. The host authenticates the user, checks permissions on every operation and signs requests on the server. Keep site sessions, the signing key and internal endpoints out of client code. Use a separate, stable random key per deployment. For an installed package, run `mors-creator-lab --setup-key` once as the user running both servers. From a source checkout, use `node scripts/setup-creator-lab-account.mjs`. Preserve `~/.config/mors-creator-lab/bridge.key` with the workspace, or set a matching server-only `CREATOR_LAB_BRIDGE_KEY` (32 random bytes encoded as 43 base64url characters). Losing or rotating the key changes the account identifiers.

Profile, page editor and organizer requests have distinct signature scopes. An account can link entries in one contest and judge others. Original private links still work independently of the site login. The organizer runs inside an isolated document and accepts its catalog path from the hosting page. The host can replace the versioned theme style and marked logo in the HTML it delivers. Never rewrite user content or script hashes. The local service does not provide a public login endpoint.

## My entries

Choose **My entries** from **My profile** or open [the local dashboard](http://127.0.0.1:8756/me). The dashboard uses private links. It requires no email address, registration or external account.

1. **Save to My entries in this browser** is checked by default on the submission form. Your first saved entry creates a dashboard. If you share a browser profile, check whose dashboard is open first. You can uncheck the box and keep just the private entry link. Saving to the dashboard is a separate step after acceptance. A failure to save does not cancel the submission.
2. Keep the private link from each confirmation page. Use **Add entry link** to bring an earlier entry into the dashboard or **Add to My entries** on its confirmation page. Opening a private entry link alone never adds it. A creator name cannot grant access, even if two submissions use the same name.
3. Filter by contest or status. Expand an entry's file list to check what you submitted. The dashboard updates automatically while open. A preview stays private to the organizer. When the status becomes **Report ready**, choose **Open report** or the download button for a standalone HTML copy.
4. Choose **Dashboard link → Copy link** and keep the link private. Use **Open dashboard** with that link to return after signing out or in another browser on the same machine. Confirm only a link you trust. Anyone with the dashboard link can read its current and future saved entries and reports, and manage its list.
5. **Sign out** removes the saved dashboard key from this browser. It leaves the dashboard, other browser sessions, private links, downloads and browser history intact. Use separate browser profiles on a shared computer. To rebuild access without the dashboard link, add each private entry link again.

Removing an entry from **My entries** only changes this dashboard. It does not withdraw the contest submission. If the organizer removes a submission or replaces a receipt, the previous receipt loses access on the server. Add the new private entry link to restore that row. The dashboard does not display stale filenames, titles or reports for revoked links.

The browser stores the dashboard access key in local storage on the participant origin until sign-out. The workspace stores a private index under `participants/` keyed by a digest, with receipt digests and internal references. Dashboard reads and report requests recheck the original receipt against its contest and entry. The dashboard never lists work by author name or uses organizer or judge access. Keep the workspace, browser profile and links private.

## Participant portal

1. In a draft contest, choose **Entries → Open submissions → Open form**. **View form link** retrieves the same form. Anyone with this contest link can submit work while the form is open. It gives no access to the roster, author links, ballots or reports.
2. Enter a title and an optional creator name. Titles appear in the standings. The creator name appears in the organizer and the author's private report. Judges see just the dialogue. Avoid identifying details in content that can appear in replies.
3. Choose or drop at least one asset. A submission can include one character card (JSON or PNG with card metadata), one MORS preset (JSON) and up to 100 MORS lorebooks (JSON). Use a unique binding for each lorebook and select its scope. The limits are 16 MiB per file and 32 MiB combined. Creator Lab checks the files with the runner before accepting them. This step does not contact a model.
4. Choose **Submit entry** and **Copy link** on the confirmation page. Save this private link. Open it again to check the status, even after closing the submission form. The page refreshes automatically during judging. After the organizer finalizes results, **Open report** shows the interactive report and **Download HTML** saves an offline copy. Previews are private to the organizer.

The organizer's **Entries** tab updates automatically. Accepted submissions are locked. To correct a submission, remove it before the run and ask the author to resubmit. Removal invalidates the private link. If an author loses a link, use the lock icon on that entry to replace it and give the new link only to that author. Copying a contest creates independent entries without copying submission access. **Close form** invalidates the shared link. Reopening generates a fresh link. Starting a run closes the form automatically.

The portal runs on a separate loopback listener at `127.0.0.1:8756`. No accounts, email or external hosting are involved. A non-default organizer port selects a random participant port unless you specify `--participant-port`. Keep the same port and workspace across restarts for saved links. The jury URL setting does not affect the portal. All local interfaces assume a trusted computer. Anyone using the computer can open the organizer. Treat private links and browser history as sensitive.

Direct form links and private receipts use different credentials in URL fragments. The browser sends the relevant credential as a bearer token in same-origin POSTs. The contest page uses its own public page ID to reach the form without revealing the direct link. At submission the browser generates a random 256-bit receipt key. Only its digest is stored with the submission. The server resolves the entry from that credential for status and final report requests. Never expose the local listeners or workspace directly to the internet.

## Web reviews

1. Run the contest, then open **Jury**. Use **Preview** to check the dialogue for identifying details. The sheet hides author, entry and model metadata, but the dialogue itself may give clues.
2. Select **Create link** for each sheet, then **Open review** to test it on this computer. Use **View link** to retrieve the same invitation. Keep Creator Lab running. By default even a copied link works only on this computer.
3. Each judge rates or skips replies and can leave feedback for the author. Creator Lab saves drafts on the server. Reopening the link restores that judge's work. Only **Submit review** counts. Once submitted, a link shows a receipt and cannot read back or change the ballot. An offline import for the same sheet also closes it.
4. The organizer refreshes about every three seconds. Drafts show a progress count. After submission, expand a work under **Submitted feedback** for the criterion averages and anonymous comments. Reports use the same validated ballots. A new ballot invalidates any provisional reports.

Treat each link as a password. Anyone with the link can read the assigned dialogue, resume its draft and submit it. There is no identity verification. Invitations expire after 30 days or on finalization. **Revoke** invalidates a link and clears its unsubmitted draft. Create another link to reassign the sheet. Keep the workspace private, including invitations and drafts.

## My reviews

Open [My reviews](http://127.0.0.1:8755/review/me) on the jury server. No registration is needed. The dashboard lists only invitations you choose to save. Keep identifying information out of contest titles, which judges can see in the queue.

1. Choose **Add invitation** and paste your private review link, or choose **Save to My reviews** from the sheet itself. Confirm **Add review**. The first saved invitation creates your private dashboard. Use the same dashboard for each contest. Opening an invitation on its own does not add it.
2. Filter by **To do** for unfinished reviews. The queue refreshes automatically and shows the expiration date, rated replies and skips. A partial rating or comment remains in the draft. It does not count as a reviewed reply.
3. Use **Continue review** to return to the last reply if unfinished, or advance to the next unfinished reply. **My reviews** on the sheet waits for the draft to save before returning. **Ready to submit** means all replies have been rated or skipped. **Check & submit** opens the sheet for a final check. Only **Submit review** sends the ballot.
4. A submitted review stays locked, including when the organizer imports an offline ballot. After finalization, saved valid invitations retain a summary. You cannot reopen the dialogue or ballot. Removing a review from this list leaves the draft and any submitted ballot with the organizer. Re-add the original invitation while valid. If an invitation expires or is revoked, request a new one and add it explicitly.
5. Save **Dashboard link** privately. Choose **Open dashboard** to return in another browser on this computer. Confirm only your own link. Anyone with it can see and manage the list, read unfinished drafts and submit current and future saved reviews. **Sign out** clears this browser’s dashboard key. It leaves the original invitations, browser history and other browser profiles intact. Use separate browser profiles on shared computers.

The browser stores the dashboard key on the jury origin. The local workspace stores a private index under `reviewers/` with invitation digests and internal references. The dashboard API checks the saved invitation for every sheet request. The list omits the dialogue, comments, ratings, entry names, author details, model identifiers and invitation secrets. Participant and jury dashboards use separate credentials and routes.

## Connecting a jury site

The organizer and jury listen separately on `127.0.0.1`, by default on ports 8754 and 8755. A non-default organizer port selects a random jury port unless you specify `--jury-port`. The local workflow needs no external service.

A future site deployment can set `--jury-url https://jury.example/review` to configure the invitation address and allowed browser origin. A bare HTTPS origin defaults to `/review`. This setting opens no external port and makes no connection to the site. It does not configure hosting, certificates or synchronization. The Node entry point `createLab(workspacePath, juryUrl?)` from `@mors-rp/bench-contest/lab` returns the organizer `server`, the separate `jury.server` and `participants.server` listeners and their shared `workspace`. Use a single writer per workspace. A separately hosted site and a laptop would need an authenticated data exchange before they could share reviews.

For a co-located deployment, route only the jury paths below through an HTTPS proxy to the **jury listener**. Keep the organizer, its API and the workspace private. Preserve the path prefix or strip it down to `/review`. Preserve the browser's `Origin` and `Authorization` headers and use the configured public host or the local listener host. Serve the page directly without framing, analytics, URL rewriting, caching or logging credentials. Apply request and rate limits at the site boundary.

- `GET /review` returns the empty review page. The invitation secret follows `#` in the link. Direct sheet requests use `Authorization: Bearer <secret>` on same-origin JSON requests.
- `POST /review/load` accepts `{}` and returns ordered scenes of `{user, reply}` pairs, a revision and an optional draft.
- `POST /review/draft` takes `{revision, draft}` and returns the new revision. A draft contains a zero-based `current` position and one `{scores, comment, skipped}` mark per reply in order. The server owns the mapping to the private ballot.
- `POST /review/submit` takes the same shape with complete ratings or skips. Success and repeat submissions return `{submitted: true}`. A stale revision returns 409. Invalid or closed invitations return 403 or 410.
- `GET /review/me` and its relative static assets serve My reviews. `POST /review/me/start` takes an invitation bearer and returns a private dashboard key. Subsequent requests use the dashboard bearer. `POST /review/me/add` takes `{invitation}`, `/review/me/reviews` takes `{}` and `/review/me/remove` takes `{id}`. Never log request bodies or authorization headers.
- Saved sheets use `POST /review/me/<id>/load`, `draft` and `submit` with that dashboard bearer. The row ID alone grants no access. All POSTs require `Content-Type: application/json`. Draft and submission bodies are limited to 16 MiB. Other requests accept up to 1 KiB.

## Try a round

From the repository root with Node.js 22+, run `npm ci` and `npm run build`. This example uses [two sample cards](examples/contest.json), one preset, a shared lorebook and a scripted endpoint. No model download or API key is needed. Start a fresh example server.

```sh
npm run serve -- --script packages/contest/examples/replies.jsonl --out runs/ferry-captures.jsonl
```

In a second terminal, validate the entries and start the round.

```sh
npm run contest -- plan packages/contest/examples/contest.json
npm run contest -- run packages/contest/examples/contest.json --out runs/ferry
```

The plan lists two entries, two conversations and four replies per sheet. Give one file from `runs/ferry/review/sheets/` to each juror after checking the dialogue. **Keep the rest of the round directory private.** Jurors open their own HTML in a browser, rate or skip every reply and select **Download ballot**. Save each returned `*.ballot.json` in `runs/ferry/review/returned/`. Draft files belong to jurors and cannot be collected.

```sh
npm run contest -- finish runs/ferry --preview --out runs/ferry-preview
npm run contest -- finish runs/ferry --out runs/ferry-final
```

Preview works even before the first ballot arrives. The final command requires all assigned ballots and enough ratings for every reply. Both commands read the saved round offline. Use a fresh output directory each time. The installed command is `mors-bench-contest`.

## Prepare a real contest

### Optional context experiment

In **Models → Context experiment**, choose one scored Ollama profile and a larger context window. For example, select an 8,192-token profile and enter 16,384. Choose **Off** to remove the comparison. The organizer shows the extra generation cost separately from the workload per juror.

For the CLI, set `"context_experiment": { "model_id": "local", "context_tokens": 16384 }` in the contest manifest. The model ID must match an Ollama profile with a smaller, explicit context. The experiment reuses the same model, assets, scenarios, seeds, sampling parameters and output cap. Each conversation starts fresh with its own history. Keep `context-experiment.jsonl` private alongside the scored journal and resume the round as usual after a pause.

Only the original journal feeds the jury, rankings and technical totals. A failed experimental request leaves unmatched turns out of the comparison. Personal reports pair successful turns by entry, scene, seed and turn, under the same text visibility settings as the scored run. The separate comparison never awards points.

### Long Context Challenge

After choosing the two windows under **Models**, open **Long Context Challenge** and import a JSON scene. Both windows run the separate script from a fresh history for each entry and seed. The first scored scene supplies the MORS settings, with the usual entry overrides. The challenge never contributes scores, technical totals, jury tasks or rankings. Remove it independently to keep just the short comparison.

A challenge document for the editor can look like this. For CLI runs put the same object inside `context_experiment.challenge` in the manifest.

```json
{
  "id": "coat-check",
  "turns": ["My claim slip reads C42.", "Which number was on my slip?"],
  "checks": [{"scenario_id": "coat-check", "turn": 2, "memory_recall": ["C42"]}]
}
```

Use the scene ID on each check and combine all checks for one turn in a single object. A 60-turn scene with two seeds adds 240 replies per entry. **Review & run** lists this cost separately. **Pause** and **Resume** preserve completed turns in `challenge-baseline.jsonl` and `challenge-larger.jsonl`. Keep both journals private. They are bound to the review and cannot be substituted after sheets have been issued.

The personal **Long Context** section compares complete pairs and links memory checks to the respective turns. The contest report privacy setting applies to every run. Failed or missing turns leave gaps. An earlier message can be trimmed even if its contents were repeated later.

### Manifest

Create an organizer-owned [manifest](schemas/contest.schema.json) and a shared [Runner suite](examples/suite.json). Use [local model profiles](../runner/README.md#run-local-models) with installed model names. The manifest selects assets explicitly. Review each submitted file before adding its path.

```json
{
  "format": "mors.bench.contest",
  "version": "0.1",
  "title": "The Last Ferry",
  "suite": "suite.json",
  "expectations": "checks.json",
  "judges": 3,
  "min_reviews": 2,
  "entries": [
    { "id": "entry-01", "title": "The Brass Key", "author": "Alex", "mors": { "card": "key.json" } },
    { "id": "entry-02", "title": "The Tide Ledger", "author": "Lee", "mors": { "card": "ledger.json" } }
  ]
}
```

- Each entry supplies at least one of `card`, `preset` or `lorebooks` inside `mors`. For a preset contest put the shared card in the suite and use `"mors": { "preset": "entries/a.mors.json" }`. For a lorebook contest use `"mors": { "lorebooks": [{ "binding": "harbor", "kind": "character", "path": "entries/a.lore.json" }] }`. A supplied list replaces the template list. Each combined scenario must have a preset. Run separate rounds for tracks that use different rules.
- Entry assets, the suite path and optional [expectations](../metrics/README.md#optional-checks) resolve relative to the manifest. Assets in the shared template resolve relative to the suite. Expectations refer to the template suite ID and its scenario IDs. Contest repeats each check for every entry.
- Use unique, public-safe entry IDs and titles. The optional author label appears only in the personal report. The generated scenario `entry-2.scene-1` means the second entry and the first template scene. Every entry receives the same models, sampling settings, seeds and scripted player turns. The panel sees dialogues in a different order with turns kept in sequence.
- `plan` validates files and checks without calling a model. `run` records every attempt and embedded MORS Trace in `run.jsonl`. If a conversation fails or you stop the run, fix the model service and repeat the same command with `--resume`. Completed turns are preserved. Keep all input files unchanged. Sheets appear only after every turn succeeds. Once issued, a round cannot be resumed or reissued in place.
- The panel size and rating minimum are fixed at the start. The minimum defaults to one. Each juror receives every reply. Skipping a reply contributes no score. Duplicate, foreign, invalid or partial ballots are rejected. To correct a ballot, replace the earlier copy with a complete export from the same sheet. Keep exactly one file per juror.

## Scoring and outputs

Each juror rates character voice, prose, continuity and player agency from 1 to 5. Average the votes for each reply and criterion, then average the reply means for each criterion. The overall score averages all four unrounded criterion means. Every reply has equal weight, even after skips. A two-turn scene therefore counts twice as much as a one-turn scene. Technical checks never affect the ranking. The final score is rounded to two decimal places. Ties share a place, for example 1, 1, 3. Changing the model filter keeps the overall places.

| File | Audience and contents |
| --- | --- |
| `review/sheets/*.judge.html` | One file per juror. Includes the recorded dialogue and rubric. |
| `review/private.judge-key.json`, `review/run.metrics.json`, journal and plan | Organizer only. Retain the whole round together. |
| `results.standings.html` and `results.standings.json` | Entry IDs, titles, model profiles, scores, coverage and technical counts. No private author field, comments or dialogue. Check names before publication. |
| `reports/<id>.report.html` | Private report for this entry only, with place, score, model comparison, checks, suggestions and anonymous comments linked to turns. |
| `gaps.contest-private.json` | Preview only. Lists replies below the review minimum. Previews never award places. |

Keep round data out of source control. Contest writes private files and never sends results. Reviewers may recognize a work from the text. Comments may quote a conversation or reveal identity. Review the [Judge privacy guidance](../judge/README.md) and each report before sharing. File consistency checks catch accidental mix-ups. They do not authenticate the reviewer.

## JavaScript API

```js
import { planContest, runContest, finishContest } from '@mors-rp/bench-contest'

const file = 'packages/contest/examples/contest.json'
const plan = await planContest(file)
const round = await runContest(file, { out: 'runs/ferry' })
// After all jurors have returned their ballots:
const result = await finishContest('runs/ferry', { out: 'runs/ferry-final' })
```

### Editing speech and severity

In **Scenes → Edit checks** choose **Full reply** or **Direct speech** for a text rule. The latter combines every utterance in quotation marks or on a dialogue line starting with a dash. Bare replies are checked in full. Use **No dialogue** to flag explicit speech during a silent beat. These checks cannot attribute a line to a speaker.

Select **Technical error** or **Diagnostic warning** independently for each row. Only technical outcomes count toward the technical pass rate. Warnings have separate counts in standings and personal reports. Neither affects jury scores. Existing JSON defaults to full replies and technical errors. Export the entire checks file to retain per-rule options.

In **Contest settings → Private report content**, choose checks and feedback only (the default), model replies only (`"include_replies": true`), or full turns (also set `"include_requests": true`). Full turns show each author the test message immediately followed by the corresponding model reply for their entry. This discloses the player lines in that entry’s scenes. Existing reply-only rounds keep their original visibility. Other entries, system prompts, the organizer journal and raw Traces stay private. Review the preview before releasing results.
