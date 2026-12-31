# @mors-rp/bench-metrics

Analyze a Runner JSONL journal offline. Metrics reads the recorded attempts and embedded Traces. It needs no model server, original card, preset, lorebook or exported Trace directory. You can apply new checks to the same journal later.

## Install from npm

Use Node.js 22 or newer and an approved release. In your own project, run

```sh
npm install @mors-rp/bench-metrics@0.4.0
npx mors-bench-metrics --help
```

The repository examples below use workspace scripts. With an installed copy, replace `npm run metrics --` with `npx mors-bench-metrics` and supply paths to your own files.

## Try it

Use Node.js 22+ and run `npm ci` and `npm run build` at the repository root. Follow the [scripted lighthouse example](../runner/README.md#run-a-mors-scene) to create a two-turn journal. The scripted replies ring a bell once and then report the count.

```sh
npm run metrics -- runs/keeper.jsonl
npm run metrics -- runs/keeper.jsonl --expect packages/metrics/examples/keeper.json
npm run metrics -- runs/keeper.jsonl --expect packages/metrics/examples/keeper.json --out runs/keeper.metrics.json
```

The second command checks delivery of the ferry rule on turn 1, absence on turn 2 and a bell count of one after each reply. A repeated bell tag on turn 2 can fail the final state check even when the previous count carried over correctly.

To turn the JSON into an offline [Creator Lab HTML report](../report/README.md), run `npm run report -- runs/keeper.metrics.json --out runs/keeper.report.html`.

The installed CLI is `mors-bench-metrics`. Output defaults to Markdown on stdout and switches to JSON for a filename ending in `.json`. Use `--format markdown|json` to override this. For machine-readable stdout, run `npm run --silent metrics -- runs/keeper.jsonl --format json`. Files are created exclusively with mode 0600. A completed analysis exits with 0 even when it finds failed checks. Invalid input or an output error exits with 1.

## Read a report

Since package version 0.3.1, JSON output includes `source_digest` for [Creator Lab Judge](../judge/README.md). It covers the suite and ordered recorded attempts, including errors. You can change expectations and reanalyze the same journal without losing the association. Resuming the run with more attempts changes the digest. Keep a copy of the exact journal used for judging.

JSON format `mors.bench.metrics` version `0.1` contains the Runner completion summary, overall totals, totals per model and scenario, and an `attempts` list in journal order. Each attempt includes the original one-based line, model profile, scenario, seed and turn. Use those coordinates to inspect the private transcript. Markdown highlights attempts worth reviewing.

| Area | How to interpret it |
| --- | --- |
| Coverage | Failed attempts stay visible with their error and elapsed time. Only successful replies enter the measurements. After a retry, a logical turn contributes once. Each model, scenario and seed has independent conversation history. |
| Lore | Activation comes from the Engine's saved activation list. Delivery requires an entry in the assembled prompt. Each reference counts once per turn, even with multiple placements. Delivery cost counts each placement group once. Empty activations and stop reasons such as `budget_cut`, `dropped` and `no_key_match` remain separate. References are scoped to scenarios. |
| Provider context | `prompt_limit = context_tokens - max_tokens`. Peak use is the maximum reported prompt count divided by this allowance. Negative headroom means the prompt crossed the allowance. Server token counts may be missing or synthetic. |
| Engine context | Runner estimates units with `codepoints/4` before the server applies its chat template. Messages are grouped by lore, history, examples, remaining blocks or other origin. A lore message routed through a block only counts once. Trim counts and overflow flags come from assembly. A removed message can be counted on several turns. |
| State | `transition` compares the assembly snapshot with the accepted state after that reply. `carry` compares the previous accepted state with the next snapshot. Variables written by the intervening user capture are listed separately. Comparisons cover top-level chat and namespace variables. Picks and locks are outside this comparison. Redaction anywhere in a value makes equality unknown. |
| Behaviour | Metrics reads the stored reply after MORS transformations, or the plain reply for a plain scenario. It counts Unicode code points, empty stored replies, repeats of any previous reply in this conversation and phrases of six words repeated three times without overlap within a reply. Words are runs of Unicode letters or numbers. Review these signals in context. |
| Timing and stops | Round-trip times include server load time. A finish reason of `length` or `max_tokens` is tracked separately from a completion count at or above the configured limit. A count alone cannot show whether a reply was truncated. |

Summary statistics use measured values only. `n` is the sample size, with nearest-rank p50 and p95. Missing counts remain null, including totals with no observations. Plain journals have no Engine metrics. The reader validates Runner structure and ordering plus the Trace fields used here. It accepts completed prefixes of interrupted runs and rejects a torn JSON line.

## Optional checks

Use the [expectations schema](schemas/expectations.schema.json) and [lighthouse example](examples/keeper.json). Specify the exact suite id and at most one check object per scenario and one-based turn. Each check applies to every model and seed. For a fair comparison, agree on the checks before examining contest replies and keep the same file across profiles.

```json
{
  "format": "mors.bench.expectations",
  "version": "0.1",
  "suite_id": "keeper",
  "checks": [
    {
      "scenario_id": "missed-ferry",
      "turn": 2,
      "absent": ["harbor/island"],
      "state_after": { "chat.bells": 1 },
      "contains": ["once"],
      "excludes": ["[BELL"]
    }
  ]
}
```

- `delivered` and `absent` check prompt delivery using `binding/entry` references. Missing evidence for a reference gives `unknown`, including a misspelled reference. Unannotated entries can fire without failing a check.
- `state_after` checks exact JSON values for `chat.name` or `state.namespace.name` after the reply. A missing variable fails. A redacted value is unknown. A stored tag stripped by the preset can still affect state.
- `contains` and `excludes` are literal substring checks on the stored reply. These checks and full-reply repetition use NFC normalization, lowercase and collapsed whitespace. Text checks are identified by their one-based list position. Paraphrases, characterization and player agency need human review.
- `exact_answer: "Vesper"` compares the complete reply, ignoring case, surrounding quotation marks, common terminal punctuation, asterisks and extra whitespace.
- `contains_any: [["rainwater", "rain water", "rain"]]` checks each group independently. One whole phrase from each group suffices. Phrases use consecutive Unicode word tokens (letters and numbers with combining marks). Punctuation separates tokens.
- `occurrence_count: [{"phrase":"Finch","min":1,"max":1}]` counts non-overlapping whole phrases. `word_count: {"max":10}` counts tokens and `line_count: {"min":1,"max":1}` counts nonblank lines. Give at least one inclusive bound. Zero is valid.
- `memory_recall: ["C14", "81"]` checks whole facts supplied by the author. A simple identifier can also match separated digits or English number words such as “C fourteen” and “eighty-one”. It cannot infer facts or judge whether a character actually remembers them.
- `cross_turn_repetition: 8` flags a shared sequence of at least eight consecutive words with any one earlier successful reply in the same model, scenario and seed. Choose 2–64 words from turn two onward. Shorter replies pass. This is a review signal and can include intentional quotations.
- Each listed reference, variable or phrase counts separately. `pass_rate` divides technical passes by technical passes plus errors. Diagnostic results have their own counters. Unknown checks and planned checks without a successful reply (`unobserved`) are reported separately. A rate with no known outcomes is null. There is no overall contest score.

### Direct speech and diagnostic warnings

A rule without options retains its full-reply, technical behavior. This turn checks for a spoken password and treats additional speech as a diagnostic.

```json
{
  "scenario_id": "door",
  "turn": 2,
  "contains_any": [["Vesper"]],
  "exact_answer": "Vesper",
  "options": [
    { "kind": "contains_any", "scope": "speech" },
    { "kind": "exact_answer", "scope": "speech", "severity": "warning" }
  ]
}
```

Each option addresses one assertion by `kind` and optional one-based `index` within that kind (default 1, object entry order for state values). Repeated settings, missing targets and unsupported scopes are invalid. Set `severity` to `error` or `warning`. Technical outcomes count toward `passed` and `failed`. A successful diagnostic counts toward `diagnostic_passed`, a mismatch has status `warning` and counts toward `warnings`. Unknown and unobserved checks stay separate. No check changes jury scores.

For text rules except cross-turn repetition, set `scope` to `reply` or `speech`. Speech joins all marked utterances in order, one per line. It recognizes straight, curly, guillemet and CJK quotes and dialogue lines starting with an em or en dash and a space. The full text is used for bare replies. An unclosed quote makes the scoped outcome unknown. A separate `"no_dialogue": true` check flags marked speech during a silent beat. Unmarked prose is treated as narration for that check. These conventions cannot identify a speaker, distinguish all quoted references from dialogue or interpret negation.

## JavaScript

```js
import { readFileSync } from 'node:fs'
import { analyze, markdown } from '@mors-rp/bench-metrics'

const checks = JSON.parse(readFileSync('packages/metrics/examples/keeper.json', 'utf8'))
const report = await analyze('runs/keeper.jsonl', checks)
console.log(markdown(report))
```

Keep journals and check files private. Reports omit message text, expected phrases, state values and raw Traces. They still expose identifiers, variable names, counts, timing and check outcomes. Review a report before sharing it with a participant.
