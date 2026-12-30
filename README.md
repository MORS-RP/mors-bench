# MORS Bench

MORS Bench helps you see what a roleplay frontend sends to a model and compare how local models play the same scene.

- [Runner](packages/runner/README.md) sends scripted user turns to local Ollama and OpenAI-compatible servers, records each response and resumes interrupted conversations. [Run a character card with a MORS preset and lorebook](packages/runner/README.md#run-a-mors-scene) to export a Trace for every turn.
- [Metrics](packages/metrics/README.md) reads Runner journals offline. Compare lore delivery, context use, state and reply patterns by model and scenario, then check specific turns against optional expectations.
- [Creator Lab Report](packages/report/README.md) builds a standalone HTML file in English for each author, with interactive charts, model comparisons and advice linked to individual attempts.
- [Creator Lab Judge](packages/judge/README.md) supports personal [web review links](packages/contest/README.md#web-reviews) and offline blind sheets. The organizer collects ratings and adds comments to each author's report.
- [Creator Lab profile](packages/contest/README.md#creator-lab-profile) opens your local entry and review dashboards. A host site can connect accounts using the optional signed bridge.
- [My reviews](packages/contest/README.md#my-reviews) lets each judge save private invitations across contests, track rated and skipped replies, and resume the next unfinished reply.
- [Creator Lab Contest](packages/contest/README.md) runs every entry against one shared test plan, prepares blind sheets and collects ballots into English standings and private reports.
- [Creator Lab Organizer](packages/contest/README.md#local-organizer) is a local web interface for creating contests, choosing covers and models, running scenes, collecting ballots and exporting results.
- [Creator Lab Participant](packages/contest/README.md#participant-portal) lets authors submit cards, presets and lorebooks, track their own entry and open or download their final report on this computer.
- [My entries](packages/contest/README.md#my-entries) brings a participant’s saved submissions, live statuses and personal reports together across contests in a private local dashboard.
- [Creator Lab Contest page](packages/contest/README.md#contest-page) gives each contest a local link with its rules, dates and submission form. After judging, the same page shows winners and final standings.
- [All contests](packages/contest/README.md#all-contests) is the local participant home for searching active, upcoming and completed contests, entering open rounds and viewing final results.
- [Endpoint](packages/endpoint/README.md) captures frontend requests in JSONL and serves scripted replies or forwards requests to a configured provider.

## Quick start

You'll need Node.js 22 or later and npm. From the repository root, install the dependencies, build the endpoint and start the sample script.

```sh
npm ci
npm run build
npm run serve -- --script packages/endpoint/examples/tavern.jsonl --out captures.jsonl
```

With the endpoint running, play a short scenario from another terminal. No model or API key is needed.

```sh
npm run runner -- run packages/runner/examples/endpoint.json --out runs/tavern.jsonl
npm run runner -- inspect runs/tavern.jsonl --transcripts
npm run metrics -- runs/tavern.jsonl
npm run report -- runs/tavern.jsonl --title "At the Tavern" --out runs/tavern.report.html
npm run judge -- prepare runs/tavern.jsonl --judges 2 --out runs/tavern-round
```

For real models, see [Runner setup and examples](packages/runner/README.md#run-local-models). Keep result files private. They contain full conversations.

To try a frontend instead, start a fresh endpoint. In SillyTavern, select **Chat Completion → Custom (OpenAI-compatible)**. Set the API URL to `http://127.0.0.1:8642/v1` and the model to `bench-main`. The first reply will be “The barkeep looks up.”

To try the endpoint without a frontend, open a second terminal in the same directory and send a request.

```sh
curl -sS http://127.0.0.1:8642/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"bench-main","messages":[{"role":"user","content":"Hello"}]}'
npm run inspect -- captures.jsonl
```

The inspector shows how many calls each lane received, how large the requests were and the last prompt. **Keep captures private.** They can contain chat history, lore and system instructions. Git ignores JSONL files outside the examples directory.

## Scenarios

- [memory-distance-01](scenarios/memory-distance-01/README.md): does a fact from the first message still reach the
  model 10, 50, 100 and 250 messages later? A history fact, a lore fact and an update, checked in the request the app
  sends. Includes SillyTavern files, endpoint scripts, a checker and first results for the MORS Playground engine.

## Run a contest

After building, start the **[local organizer](packages/contest/README.md#local-organizer)** with `npm run lab -- --open`. On Linux, `npm run lab:launcher` adds **MORS Creator Lab** to your applications menu for future launches. All contest operations are available in the browser.

The [two-entry example](packages/contest/README.md#try-a-round) includes character cards, a preset, a lorebook and a scripted endpoint. Validate the plan without contacting a model.

```sh
npm run contest -- plan packages/contest/examples/contest.json
```

## Development

| Command | What it checks |
| --- | --- |
| `npm test` | Builds all six TypeScript packages and runs integration tests on Node.js |
| `npm run test:bun` | Runs the same test suite on Bun |
| `npm run test:package` | Installs all six archives, exercises a contest from plan to standings and verifies the five Creator Lab tarballs |
| `npm run release:check` | Runs Node, Bun and package checks and writes local checksums without uploading anything |

You can also run the compiled server with Bun.

```sh
bun packages/endpoint/dist/cli.js serve --script packages/endpoint/examples/tavern.jsonl
```

Sign off every commit with `git commit -s` (DCO). Do not force-push. See the [release checklist](RELEASE.md) for the release process.

## Documentation

- [Supported APIs, scripts and CLI options](packages/endpoint/README.md)
- [Verification results and SillyTavern smoke test](packages/endpoint/NOTES.md)
- [JSONL schemas for scripts and captures](packages/endpoint/schemas)
- [Apache-2.0 license](LICENSE)
