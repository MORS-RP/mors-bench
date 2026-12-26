# @mors-rp/bench-endpoint

A local HTTP endpoint for measuring the requests a roleplay frontend assembles. Capture the original UTF-8 body, compare normalized prompts and replay scripted responses without buying generations. Runs on Node.js 22+ and Bun.

## Run

From the repository root, run `npm ci && npm run build` and use `node packages/endpoint/dist/cli.js` in place of the installed command below. The package also exports `createBench(options)`, which resolves to a Node HTTP server. The caller chooses when and where to listen.

```sh
mors-bench-endpoint serve --script story.jsonl --out captures.jsonl
mors-bench-endpoint serve --mode echo --echo "Ready" --port 8643
mors-bench-endpoint inspect captures.jsonl
```

The defaults are `--host 127.0.0.1 --port 8642 --mode scripted --out captures.jsonl`. Leave the host unchanged on a shared network. The runner API has no authentication. Anyone with access can read captured conversations, change the scenario, supply a server-side script path or use a configured paid upstream. Use trusted scripts. Patterns run as JavaScript regular expressions.

| API | Requests |
| --- | --- |
| OpenAI Chat | `POST /v1/chat/completions`, `GET /v1/models` |
| OpenAI legacy text | `POST /v1/completions` |
| Anthropic Messages | `POST /v1/messages`, accepts `x-api-key` and `anthropic-version` |
| llama.cpp | `POST /completion` |
| KoboldCpp | `POST /api/v1/generate`, `POST /api/extra/generate/stream`, `GET /api/v1/model` |

Set `stream: true` for SSE. KoboldCpp selects streaming by URL. For SillyTavern, the server also handles `GET /api/v1/info/version`, `GET /api/extra/version` and `POST /api/extra/tokencount`. These probes and model lists do not advance the script. Unknown routes return JSON with HTTP 404 and enter the capture. A browser request with a different Origin cannot run a generation, reach a provider or change a session. The capture records the HTTP 403 denial without consuming a rule or advancing a lane.

## Scripts

Save this as `story.jsonl`, one JSON object per line. A complete example ships in [examples/tavern.jsonl](examples/tavern.jsonl).

```jsonl
{"format":"mors.bench.script","version":"0.1","on_exhausted":"error"}
{"match":{"lane":"main","call":1},"reply":{"text":"The barkeep looks up.","reasoning":"A guest.","stream":{"chunk_size":4,"delay_ms":20,"ttft_ms":100}}}
{"match":{"lane":"aux","contains":"Summarise"},"reply":{"text":"A guest arrived."},"repeat":true}
{"match":{"lane":"main"},"reply":{"text":"What brings you here?","finish":"stop"},"repeat":true}
```

- The default map is `--lanes bench-main=main,bench-aux=aux`. A path prefix such as `/aux/v1/chat/completions` wins over the model. Prefixes can be `main`, `aux` or any mapped lane. Unmapped models use `main`.
- All supplied conditions must match. `call` starts at 1 per lane. `contains` is case-sensitive and `regex` is a JavaScript Unicode pattern without delimiters. Both examine the **last user message** in chat or the **whole prompt** for text APIs. Parts are joined with newlines.
- Rules are checked in file order. A rule is consumed once across the session unless `repeat` is true. Put broad repeating rules last. The capture counts rules from 1, excluding the header.
- Without a match, HTTP 500 and `unscripted` are the default. `repeat_last` reuses the most recent matched rule in the same lane. A lane with no prior match still fails. An unmatched generation consumes a call number. Disable automatic SDK retries when measuring failed calls.
- `finish` is `stop` or `length`. Optional `reasoning` becomes OpenAI chat `reasoning_content` or an Anthropic thinking block. Usage overrides accept `prompt_tokens` and `completion_tokens` or `input_tokens` and `output_tokens`. Without overrides, usage is synthetic.
- The stream defaults to 8 Unicode code points per chunk and no delay. `ttft_ms` delays the first text or reasoning delta, and `delay_ms` separates subsequent deltas. Protocol headers and start events may arrive earlier. Sampling options, tools, grammars and output schemas are recorded. Script authors supply the desired text.

The [script schema](schemas/script.schema.json) validates each line. The parser enforces header position, rule order and valid regular expressions.

## Runner

Start without a script to wait for a runner. Generation calls return `unscripted` until a script is loaded. Control operations stay out of captures. Rejected cross-origin control attempts produce a 403 record with an empty body so local paths and scripts stay private.

```sh
base=http://127.0.0.1:8642
curl -sS "$base/_bench/health"
curl -sS "$base/_bench/session" -H 'Content-Type: application/json' \
  -d '{"name":"lore-01","script_path":"story.jsonl"}'
curl -sS "$base/_bench/captures?session=lore-01"
curl -sS -X POST "$base/_bench/reset"
```

`POST /_bench/session` returns `{"session":"lore-01"}`. Omit `name` for a UUID. Supply `script_path` relative to the server working directory or absolute, or use `script` with a JSONL string or an array of records including the header. If neither is supplied the startup script is used. Invalid input returns 400 and leaves the active run unchanged.

`POST /_bench/reset` with an empty body keeps the current script and starts a fresh session with new counters and a UUID. Older records stay on disk. `GET /_bench/captures` returns JSONL for the active session unless a session is specified. Reusing a name groups runs in this view. In-flight requests keep the session they started in.

## Capture and size

The [capture schema](schemas/capture.schema.json) describes each JSONL record. One process should own each output file. Records append in completion order. Sort by `seq` for arrival order across restarts. A lane's `call` counts valid generations in the order their bodies are processed. Timestamps are UTC. `inspect` shows totals by lane and the last generation prompt, which may contain private text. Its error total includes failed and unscripted requests plus upstream HTTP 4xx and 5xx responses. The upstream count is also shown separately.

- `request.raw` is a string preserving whitespace and field order. Only `user-agent`, `anthropic-version` and `content-type` are retained from headers. Query strings are excluded. The recorder decodes JSON field names before masking credential values, including nested or escaped names. Other tokens retain their original formatting. Header names such as `x-max-tokens` do not identify credentials. Common local placeholders such as `test` and `bench` remain ordinary words in prompts and model names. Credential fields, full authorization headers and configured upstream keys are always subject to masking. Keep secrets out of the conversation itself.
- `request.normalized` has `messages` or `prompt`, `params` and `stream`. Top-level system content becomes the first system message. Content parts stay intact. The aliases `n_predict`, `max_length` and `max_completion_tokens` map to `max_tokens`. Stop sequences map to `stop` and `sampler_seed` maps to `seed`. Other parameters remain available.
- If a scripted or echo stream is interrupted, `status` is `error` and `response.text` and `response.reasoning` contain only deltas written by the server before the interruption. The full intended reply, finish and usage live in `response.planned`. A successful server write cannot confirm that a client displayed a token.
- `size.characters` counts Unicode code points in message content joined by newlines or the text prompt. Text, thinking and nested content contribute. Attachments, role labels, tool declarations and provider chat templates are outside this measure. `estimated_tokens` rounds characters divided by four up. For exact encoding of that text, cache a compatible public Hugging Face tokenizer once, then run offline.

```sh
mors-bench-endpoint fetch-tokenizer openai-community/gpt2
mors-bench-endpoint serve --script story.jsonl --tokenizer openai-community/gpt2
```

The cache lives under `$HF_HOME/mors-bench` or `~/.cache/huggingface/mors-bench`. A local directory with `tokenizer.json` and `tokenizer_config.json` also works. `size.tokens` excludes automatically added special tokens. Provider billing may differ.

## Proxy

```sh
mors-bench-endpoint serve --mode proxy --upstream https://api.example.org/v1 \
  --upstream-key-env BENCH_PROVIDER_KEY --out proxy.jsonl
```

Set the named environment variable before launch. Only proxy mode sends model requests outside the process. It may incur provider charges. Use one trusted OpenAI-compatible or Anthropic upstream per server. The optional trailing `/v1` is normalized. The lane prefix, query, frontend credentials and cookies are removed. Provider credentials come from the named variable. Redirects are not followed. The proxy masks reflected credentials before forwarding or saving the UTF-8 response. It buffers one SSE line at a time so a key split across network chunks is filtered before delivery. Other responses are filtered as a whole. Captures retain HTTP status, content type and the filtered body, including SSE framing. Upstream HTTP errors retain their status and count as `proxied`. Transport failures count as `error`.

See [NOTES](NOTES.md) for verified clients, interoperability details and limitations.
