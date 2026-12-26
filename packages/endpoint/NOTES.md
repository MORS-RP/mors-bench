# Endpoint 0.1.0 verification

## Client coverage

| Client | Checks |
| --- | --- |
| OpenAI npm 7.82.1 | Model listing, chat and legacy completions, full and streamed replies, usage-only chunk, final sentinel, reasoning |
| Anthropic SDK 1.25.0 | Full message, streamed final message, thinking and signature deltas, ping, system parts, usage and stop reason |
| Raw HTTP fetch | llama.cpp and KoboldCpp, both response modes, preserved generation parameters and native stream terminators |
| SillyTavern 1.20.1 | Isolated local profile with stock Seraphina, browser-driven streaming through Custom OpenAI and the native Kobold API |
| Local mock upstream | Prefix handling, split UTF-8 and credentials in SSE, client and capture redaction, HTTP 429 reporting and redirect handling |

No paid provider was called. The llama.cpp and KoboldCpp checks used HTTP clients against the emulator. No model weights are needed.

## Reproduce the SillyTavern smoke test

1. From the repository root run `npm run build` and `npm run serve -- --port 18642 --script packages/endpoint/examples/tavern.jsonl --out smoke.jsonl`.
2. In a separate SillyTavern profile create a World Info book, enable it globally, and add an active keyword entry for `copperbell` with content `The innkeeper hides a silver key under the north stair. MARKER_7251`. Set probability to 100%. Open a character chat.
3. Choose Chat Completion, Custom (OpenAI-compatible). Set the API root to `http://127.0.0.1:18642/v1`, model to `bench-main`, and enable streaming. Connect. Send `I ring the copperbell. What do you see? (openai)`. The first scripted reply is “The barkeep looks up.”
4. Switch to the native KoboldAI API, use `http://127.0.0.1:18642/api`, enable streaming and connect. Send the same message ending in `(kobold)`. The second reply is “What brings you here?”. SillyTavern's generic Text Completion → KoboldCpp option can instead use OpenAI legacy completions. Select the native connector to exercise the Kobold route.
5. Check the two generations in the capture. The keyword was typed, the marker was supplied only by World Info. Both must occur in each assembled request.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
for (const row of readFileSync('smoke.jsonl', 'utf8').trim().split('\n').map(JSON.parse)) {
  if (row.call) console.log(row.route, row.request.normalized.stream,
    row.request.raw.includes('MARKER_7251'), row.response.text)
}
JS
```

The browser smoke test used Playwright with a disposable copy of SillyTavern on port 18643. Both replies appeared in chat. Both `/v1/chat/completions` and `/api/extra/generate/stream` contained the marker and the user input. The first run captured 17 HTTP requests including discovery and token-count probes. A fresh profile after the capture fixes produced 16 requests. Both runs had two generations and zero errors. Probe counts depend on the profile and cache.

## Wire notes

- OpenAI chat starts with an assistant role delta. The finish chunk precedes a separate empty-choices usage chunk only when requested. A literal `data: [DONE]` closes both OpenAI streams. Legacy completions put each fragment in `choices[0].text`.
- Anthropic's stream helper reconstructs blocks by index. The event name and JSON type agree. A thinking block gets a signature delta before block stop. The signature is a fixture and cannot authenticate a real provider conversation. SDK versions send different `anthropic-version` dates, so preserve the incoming value.
- llama.cpp ends with an empty content fragment and `stop: true`. KoboldCpp uses `event: message` and a JSON token, then EOF. SillyTavern checks the two version routes before enabling native streaming and calls `/api/extra/tokencount` for context budgeting. Its reported value uses the selected tokenizer or the same estimate as captures.

## Format decisions and limits

JSON Schema describes individual lines. Script order, counters and repeat semantics are enforced by the runner. See the [format notes](README.md) for exact matching and sizing rules. The capture adds `method`, `call`, `response.http_status`, discovery API labels and `unknown`. Scripted responses record the selected semantic reply. A disconnected stream records the text and reasoning written before disconnect. Only `response.planned` contains the complete intended reply on that error path. Proxy captures hold the same sanitized UTF-8 body forwarded to the client. Requests and proxy responses must fit in memory.

These fixtures implement one text choice, plus reasoning where available. Tools, image parts and constrained-generation settings are visible in captures. The endpoint does not execute tools, enforce a grammar or simulate image-token accounting. Future revisions could include individual delta timestamps and rendered model-specific template sizes.
