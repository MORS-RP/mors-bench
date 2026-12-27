# MORS Bench

MORS Bench helps you see what a roleplay frontend sends to a model. Its first tool, [@mors-rp/bench-endpoint](packages/endpoint/README.md), records requests in JSONL and returns scripted replies. By default, everything runs locally.

## Quick start

You'll need Node.js 22 or later and npm. From the repository root, install the dependencies, build the endpoint and start the sample script.

```sh
npm ci
npm run build
npm run serve -- --script packages/endpoint/examples/tavern.jsonl --out captures.jsonl
```

In SillyTavern, select **Chat Completion → Custom (OpenAI-compatible)**. Set the API URL to `http://127.0.0.1:8642/v1` and the model to `bench-main`. Scripted mode needs no API key. The first reply will be “The barkeep looks up.”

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

## Specifications

- [Capability Manifest 0.1](spec/capabilities/0.1/spec.md), draft: what a test setup can control and observe, what a
  case requires, and how a runner decides whether the case can run. No MORS format support is needed to take part.
  With [schemas](schemas/capabilities/0.1/), [conformance rows](tests/capabilities/0.1/) and a
  [reference matcher](packages/capabilities/README.md).

## Development

| Command | What it checks |
| --- | --- |
| `npm test` | Builds the TypeScript package and runs the endpoint integration tests and the capability matcher tests on Node.js |
| `npm run test:bun` | Runs the same test suite on Bun |
| `npm run test:package` | Builds a tarball in `artifacts/`, installs it in a clean directory and tests the `serve` and `inspect` commands |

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
