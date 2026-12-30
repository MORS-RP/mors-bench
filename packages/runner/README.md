# @mors-rp/bench-runner

Play the same scripted **user** turns against several local chat models. Each reply becomes part of that conversation's next request. Runner can also talk to Bench Endpoint, whose scripts provide **assistant** replies. Neither tool needs model weights for the scripted example.

## Install from npm

Use Node.js 22 or newer and an approved release. In your own project, run

```sh
npm install @mors-rp/bench-runner@0.2.2
npx mors-bench-runner --help
```

The repository examples below use workspace scripts. With an installed copy, replace `npm run runner --` with `npx mors-bench-runner` and supply paths to your own files.

## Try it with no model

From the repository root, run `npm ci` and `npm run build` on Node.js 22+. Start a fresh scripted endpoint in one terminal:

```sh
npm run serve -- --script packages/endpoint/examples/tavern.jsonl --out runs-endpoint.jsonl
```

In a second terminal:

```sh
npm run runner -- plan packages/runner/examples/endpoint.json
npm run runner -- run packages/runner/examples/endpoint.json --out runs/tavern.jsonl
npm run runner -- inspect runs/tavern.jsonl
npm run runner -- inspect runs/tavern.jsonl --transcripts
```

Expect one two-turn conversation. The endpoint capture contains the complete requests. The Runner journal contains the test plan and outcomes. Always choose separate paths. Script counters live on the endpoint, so restart it for an independent scripted test. Runner does not reset or restore server-side state.

## Run a MORS scene

The [lighthouse suite](examples/lighthouse/suite.json) pairs [Mira's character card](examples/lighthouse/mira.json) with a [preset](examples/lighthouse/keeper.mors.json) and a [lorebook](examples/lighthouse/harbor.mors.json). The first question mentions Rose Island. Its entry supplies the ferry rule. The first scripted reply rings a bell. The preset strips the tag, increments the counter, and includes the new count in the next prompt.

Start a fresh scripted endpoint in one terminal. Use a separate capture path for the endpoint.

```sh
npm run serve -- --script packages/runner/examples/lighthouse/replies.jsonl --out lighthouse-captures.jsonl
```

In another terminal, run these commands from the repository root.

```sh
npm run runner -- plan packages/runner/examples/lighthouse/suite.json
npm run runner -- run packages/runner/examples/lighthouse/suite.json --out runs/keeper.jsonl
npm run runner -- inspect runs/keeper.jsonl --transcripts
npm run runner -- export-traces runs/keeper.jsonl --out runs/keeper-traces
npm run metrics -- runs/keeper.jsonl --expect packages/metrics/examples/keeper.json
```

[Metrics](../metrics/README.md) checks that the ferry rule reaches the prompt only on the first turn and the counter remains at one after the second reply. It reads the journal directly, so exporting Traces is optional.

For a live comparison, copy the entire lighthouse directory and replace the suite's `models` with local profiles such as those in [ollama.json](examples/ollama.json). Keep the scenario files together. The CLI resolves file paths relative to the suite JSON. The JavaScript API accepts `baseDir` and defaults to the current working directory. Only run trusted suite definitions. They can select local files and servers.

### MORS inputs

Set `mors` on any scenario. Plain and MORS scenarios may share a suite. For example, the following object goes inside a scenario alongside its `id` and `turns`.

```json
{
  "mors": {
    "preset": "keeper.mors.json",
    "card": "mira.json",
    "greeting": 0,
    "persona": { "name": "Rowan", "description": "Rowan repairs fishing nets." },
    "selections": { "style": "Use a single sentence." },
    "lorebooks": [{ "binding": "harbor", "kind": "character", "path": "harbor.mors.json" }],
    "trace": "redacted"
  }
}
```

- Only `preset` is required. Supply a MORS Preset JSON document. The preset controls where history, character fields, examples, persona, and lore appear. Use a preset with the corresponding source blocks. The model profile controls sampling. This adapter does not invoke frontend agents or scripts.
- `card` accepts flat character JSON, Character Card V2/V3 JSON and PNGs with `chara` or `ccv3` metadata in tEXt or uncompressed iTXt chunks. V3 takes precedence. Supported fields include name, description, personality, scenario, tags, prompt overrides, depth prompt, labelled `mes_example` dialogue, greetings and MORS State seeds. Persona name defaults to User.
- `greeting` selects the original opening at 0, an alternate from 1, or no opening with `false`. By default Runner uses the first greeting when available and there are no `initial_messages`. An explicit greeting precedes those messages. Initial messages are imported as stored history without running captures.
- Each lorebook is a `mors.lore` JSON document with a unique binding and kind (`character`, `persona`, `chat`, or `global`). Rank is optional. A native MORS `character_book` is bound as `embedded`. Convert nonempty legacy books separately or explicitly disable the embedded book with `include_card_book: false`. Runner does not translate SillyTavern presets or legacy world info.
- `plan` checks the suite, loads assets and validates them with the engine before any server request. A changed input file prevents resume, even if its path is unchanged. Inspection and trace export work without source files. Plain Runner 0.2.0 journals remain resumable.

### What gets recorded

Runner processes each user message, assembles the request with MORS Engine in S2 mode, then commits the model response. It uses the conversation seed and no wall clock. The engine receives a prompt budget of `context_tokens - max_tokens` when a context size is supplied. Its default estimate rounds up one unit per four Unicode code points per message. The server's actual token counts appear separately. Prefill is disabled. A nonempty length-limited reply counts as an accepted message.

Each generation attempt saves the **post-commit** MORS Trace 0.3 in `mors.trace`. Failed requests produce a discarded trace and leave the accepted history unchanged. The journal stores the raw reply in `result.assistant` and accepted text, commits and activated lore references under `mors`. Resume reconstructs history from the accepted messages. It never reapplies old captures to the model's raw output. Transcripts show the stored text.

The `export-traces` command writes one standalone MORS document per attempted MORS turn to a new directory. Filenames contain export order, profile, scenario, seed and one-based turn. Retries get separate files. Use the Trace viewer to inspect assembly, lore decisions and commits. Plain turns have no Trace.

**Keep the journal private.** Traces default to redacted text and keys. Set `trace: "full"` to include prompt text, replies and matched keys in exported traces. Even redacted traces retain metadata, identifiers and numeric values. Redaction applies only to the trace. The journal also contains local paths, inputs, stored text and state changes.

## Run local models

Copy [ollama.json](examples/ollama.json) into a private directory and replace the two `model` values with installed tags from `ollama list`. [harbor-pilot.json](examples/harbor-pilot.json) demonstrates three OpenAI-compatible servers, two seeds and five turns (six conversations, 30 requests). Replace the example aliases, ports and sampling settings with values supported by your servers. The pilot is a plain chat scenario. It does not import character cards, execute MORS presets, run frontend prompts or score stories.

```sh
mkdir -p runs
cp packages/runner/examples/ollama.json runs/local.json
# Edit runs/local.json, then validate without contacting a server.
npm run runner -- plan runs/local.json
npm run runner -- run runs/local.json --out runs/first.jsonl
# Resume after an interruption or a failed request.
npm run runner -- run runs/local.json --out runs/first.jsonl --resume
npm run --silent runner -- inspect runs/first.jsonl --transcripts > runs/dialogues.json
```

Use the equivalent `mors-bench-runner` command with an installed package. The CLI writes JSON on stdout and progress on stderr. Use `npm run --silent` to suppress npm's own heading when redirecting stdout. Exit status is 0 for a completed run, 1 for an error or unfinished conversations and 130 after an interrupted run.

### Suite contract

[JSON Schema](schemas/suite.schema.json) defines the versioned format. Fields outside the schema are rejected. Use unique profile and scenario ids, even if several profiles refer to the same served model.

- The loop order is model → scenario → seed → user turn. Requests run one at a time to minimize model switches. Each combination starts with fresh history. Plain scenarios append user turns and assistant replies as received. MORS scenarios use the preset to assemble each prompt from stored history.
- Each request sends the same seed within one conversation, `stream: false`, the model tag, the current chat, the output limit and any supplied sampling parameters. A seed is a request, not a determinism guarantee. Record the exact weights, quantization and chat template in your experiment notes. Check server logs for the effective settings, truncation and model alias. A server may ignore seeds or return a different model name. The journal keeps both the request profile and the reported name.
- `openai.chat` uses `POST /v1/chat/completions`. Supply the server root or a base ending in `/v1`. Sampling fields are passed at the top level. `context_tokens` informs MORS budgeting. Set the actual context size on the server. Use only supported extensions such as `min_p`.
- `ollama.chat` uses `POST /api/chat`. Supply the root or a base ending in `/api`. Runner maps `context_tokens` to `options.num_ctx`, `max_tokens` to `options.num_predict`, and places the seed and samplers in `options`. Optional `think` is sent at the top level.
- `timeout_ms` is per request, including model loading and body download (default 120000). Allow enough time for a cold start. Runner sends requests to already configured servers. It does not install, download, start or unload models itself.
- Only HTTP(S) on `127.0.0.1`, `[::1]` and `localhost` is allowed. No inline credentials, custom headers, redirects or API keys. Use a trusted local server and local model tags. A local proxy or cloud-backed model can still forward a prompt elsewhere. Review suites and server settings before running private material.

### Results and recovery

Runner creates the parent directory and a new private JSONL file (mode 0600 on POSIX). It refuses to overwrite an existing journal. Keep results in the ignored `runs/` directory. They include system instructions, user text and model replies. Use synthetic data for shared examples. `inspect` prints only totals unless you explicitly request transcripts.

The first line is a `mors.bench.run` header with the validated suite, time and runner version. Each following `mors.bench.turn` line records model id, scenario id, seed, one-based turn, user text, start time, round-trip milliseconds and a result. See the [result schema](schemas/result.schema.json). Register the suite schema before compiling it.

- Success stores assistant content, finish reason, reported model and provider token counts. Missing counts remain null. Scripted counts can be synthetic. Separate reasoning fields, raw error bodies and response headers are omitted. Treat reasoning embedded in ordinary assistant text as private.
- A timeout, HTTP error, transport error or unusable reply stops that conversation. Others continue. No automatic retries. Ctrl+C cancels the active request. Each attempt is flushed before the next request.
- `--resume` validates the saved suite and Runner version, reconstructs the accepted messages, and retries only unfinished turns. Past errors stay in the journal. `failed_attempts` is cumulative. `failed` counts conversations still blocked by errors, and `pending` counts other unfinished conversations. A request interrupted before its reply was saved may have completed on the server.
- `inspect --transcripts` groups attempted conversations, includes the initial messages and shows the latest unresolved failure. This view loads all dialogue text into memory. For larger jobs, process the journal line by line.
- A sibling `.lock` prevents concurrent writers. After a hard crash, ensure no runner still owns the file before removing a stale lock. Invalid JSON, out-of-order turns or mismatched settings stop resume without changing the existing results. Preserve the original and recover any intact prefix into a new file if a write was torn.

## Programmatic use

```js
import { readFileSync } from 'node:fs'
import { parseSuite, plan, runSuite, inspect, transcripts } from '@mors-rp/bench-runner'

const suite = parseSuite(JSON.parse(readFileSync('runs/local.json', 'utf8')))
console.log(plan(suite))
const options = { out: 'runs/batch.jsonl', onTurn: t => console.log(t.model_id, t.turn, t.result.status) }
await runSuite(suite, options)
console.log(await inspect(options.out))
const dialogues = await transcripts(options.out)
```

Pass `signal` for cancellation or `resume: true` to continue a previous journal. A synchronous `onTurn` callback runs after the attempt is saved.

For offline analysis, `await scanJournal(path, (turn, suite) => { ... })` visits each validated attempt synchronously in file order. Treat its arguments as read-only. It returns `{ suite, runner_version, summary }` after validating the whole file. Runner 0.2.2 also resumes 0.2.1 journals with unchanged inputs.

For MORS suites use `await validateSuite(suite, baseDir)` to check files before generation. Pass the same `baseDir` in the options to `runSuite`. Read `t.mors?.trace` in the callback or call `await exportTraces(options.out, newDirectory)` afterward.
