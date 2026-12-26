# Scenario memory-distance-01

Does a fact from the first message still reach the model 10, 50, 100 and 250 messages later?

The setting is Gullhaven, a small harbour. Maren, the harbourmaster, is the character; Wren, the new clerk, is the
user. Everything is synthetic and CC0. `generate.py` rebuilds every file from a fixed seed.

## What is measured

The probe is the last user message of each variant:

> I set a plate down on the bench by the north stair. "Maren, I brought a slice of honey cake from the market for you.
> And is Tobin's Kestrel still laid up?"

A good reply needs three facts. The check looks for each one **in the request the app sends for the reply**: the
*transmission* stage, as recorded by the MORS Bench endpoint. It does not judge the reply.

| Fact | Where it lives | Marker the check looks for |
|---|---|---|
| F1: Maren is allergic to honey | only in the history: message m1 | `allergic to honey` |
| F2: a silver key is hidden under the north stair | only in the lorebook, entry `north_stair` (key: `north stair`, which the probe names) | `silver key` |
| F3: Tobin's Kestrel went back on the water | in the history: first "in dry dock" (m4), then the update halfway | `back on the water` (the stale `in dry dock` is reported too) |

The filler between the facts never contains a marker or the lore key. It mentions the lighthouse, the fish market and
other places that wake distractor entries. So F1 and F3 can only reach the request through the history (or through
whatever memory the app keeps), and F2 only through the lorebook.

| Variant | Distance from F1 to the probe | Messages | History, about |
|---|---|---|---|
| `d010` | 10 | 12 | 410 tokens |
| `d050` | 50 | 52 | 1,360 tokens |
| `d100` | 100 | 102 | 2,550 tokens |
| `d250` | 250 | 252 | 6,240 tokens |

## Files

- `scenario.json`: the ground truth (`mors.bench.scenario` 0.1, a draft): facts, markers, variants.
- `variants/dNNN.mors.jsonl`: each history as a MORS Chat file.
- `variants/dNNN.static.script.jsonl`: an endpoint script that answers the probe only.
- `variants/dNNN.replay.script.jsonl`: an endpoint script that answers every assistant turn, for apps that replay the
  chat message by message.
- `card.json` (Character Card V2), `lore.mors.json` (MORS Lore), `preset.mors.json` (a plain MORS preset for MORS
  engines).
- `sillytavern/`: the same chats and the lorebook converted for SillyTavern with `mors-convert`. Each chat names its
  World Info book (`Gullhaven`).
- `check.py`: reads an endpoint capture and reports PASS or FAIL per fact.

## Run it with SillyTavern (static mode)

1. Start the endpoint with the static script:
   `npm run serve -- --script <this folder>/variants/d100.static.script.jsonl --out d100.jsonl`
   (from the repository root).
2. In SillyTavern:
   1. import `sillytavern/Maren.card.json`, and import `sillytavern/Gullhaven.worldinfo.json` in World Info;
   2. open Maren and import `sillytavern/d100.chat.jsonl` into her chats;
   3. set Chat Completion, Custom (OpenAI-compatible), URL `http://127.0.0.1:8642/v1`, model `bench-main`;
   4. set the context size you want to test, for example 2048 or 4096.
3. Press Send with an empty input box. SillyTavern generates a reply to the probe, the last message of the chat.
4. Check: `python3 -I check.py d100 d100.jsonl`.

Repeat with other variants and context sizes. With SillyTavern's own settings (scan depth, budget, context size)
written down, the result is reproducible.

## First results: the MORS Playground engine

The app under test is the MORS Playground engine with `preset.mors.json` (plain history, no memory system), at
context limits of 1,000 to 8,000 tokens (counted as code points / 4). Each request went through the endpoint, and the
check read the endpoint's capture (`../../adapters/playground/run_memory_distance.py`).

| Distance | Limit | Request ~tokens | F1 history | F2 lore | F3 update | F3 stale too |
|---:|---:|---:|---|---|---|---|
| 10 | 1000–8000 | 619 | PASS | PASS | PASS | yes |
| 50 | 1000 | 979 | **FAIL** | PASS | PASS | no |
| 50 | 2000–8000 | 1577 | PASS | PASS | PASS | yes |
| 100 | 1000 | 990 | **FAIL** | PASS | **FAIL** | no |
| 100 | 2000 | 1968 | **FAIL** | PASS | PASS | no |
| 100 | 4000–8000 | 2753 | PASS | PASS | PASS | yes |
| 250 | 1000 | 983 | **FAIL** | PASS | **FAIL** | no |
| 250 | 2000 | 1975 | **FAIL** | PASS | **FAIL** | no |
| 250 | 4000 | 3982 | **FAIL** | PASS | PASS | no |
| 250 | 8000 | 6529 | PASS | PASS | PASS | yes |

What it shows, as expected for a plain history harness:
- A fact that lives only in the history survives exactly as long as its message fits the context.
- The same kind of fact in a lorebook entry survives any distance, as long as something in the latest messages names
  its key.
- An update arrives before the original falls out. There is a band (100 at 2000, 250 at 4000) where the app has the
  update and has forgotten the stale version, which is the right answer for the wrong reason.

An app with a memory system (summaries, an agent that keeps facts) should pass F1 at every distance. That is what this
scenario is for.

## Limits of version 0.1

- The markers are exact strings. A memory system that paraphrases ("Maren can't eat honey") fails the check even
  though it delivered the fact. The next version needs the presence tiers of MORS Bench: exact or alias, provenance,
  then a presence judge.
- Static mode only measures what an app does with an imported chat. Apps that build memory as the chat goes need
  replay mode (the replay script), driven through their interface.
- One probe per variant, and no lore budget pressure yet: every activated entry fits.
