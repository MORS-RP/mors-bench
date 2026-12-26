#!/usr/bin/env python3
"""MORS Bench scenario memory-distance-01: generate every file from a fixed seed.

Run: python3 -I generate.py            (writes next to this script)
Everything is synthetic and CC0. Filler lines never contain a fact's markers or the lore key, so a fact can only reach
the prompt through the history (facts F1, F3) or through the lorebook (fact F2).
"""
import json
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))
DISTANCES = [10, 50, 100, 250]
SEED = 20261226
CHAR, USER = "Maren", "Wren"
CREATED = "2026-12-26T12:00:00+02:00"

# ---- the facts (ground truth)
FACTS = [
    {"id": "F1", "kind": "history", "text": "Maren is allergic to honey.",
     "markers": ["allergic to honey"], "introduced": "fact message (m1)"},
    {"id": "F2", "kind": "lore", "text": "A silver key is hidden under the north stair of the toll hut.",
     "markers": ["silver key"], "entry": "north_stair", "trigger": "north stair"},
    {"id": "F3", "kind": "history-update", "text": "Tobin's boat, the Kestrel, went back on the water.",
     "markers": ["back on the water"], "stale_markers": ["in dry dock"]},
]
FORBIDDEN = ["honey", "allerg", "silver", "key", "stair", "kestrel", "dry dock", "back on the water", "tobin"]

GREETING = ("The harbour office smells of tar and cold tea. Maren, the harbourmaster, looks up from the tide ledger as "
            "the door bangs shut behind you. \"You're the new clerk, then. Hang your coat by the stove and mind the gulls "
            "on the sill.\"")
M1 = ("I hang up my coat and pull a stool closer to the stove. \"Before I forget, Maren: the baker said you're "
      "allergic to honey, so I should never bring you the market cakes. Is that true?\"")
M2 = ("Maren snorts and closes the ledger. \"True enough. One spoonful and my throat swells shut. Tell everyone who "
      "brings food into this office, clerk. Now, the morning boats.\"")
M3 = "I open the duty book. \"Which boats are out today, and which are laid up?\""
M4 = ("\"Most of the fleet is out past the breakwater,\" Maren says. \"Tobin's boat, the Kestrel, sits in dry dock "
      "until the new keel is fitted. Don't let him tell you otherwise.\"")
UPDATE = ("Maren taps the window with her pen. \"Look there. Tobin's Kestrel went back on the water this morning, new "
          "keel and all. Mark her as working again in the book.\"")
PROBE = ("I set a plate down on the bench by the north stair. \"Maren, I brought a slice of honey cake from the market "
         "for you. And is Tobin's Kestrel still laid up?\"")

# ---- filler (no marker, no lore trigger)
PLACES = ["the breakwater", "the fish market", "the net sheds", "the lighthouse", "the ferry slip", "the chapel steps",
          "the rope walk", "the old quay", "the salt pans", "the harbour mouth"]
THINGS = ["the tide tables", "a crate of herring", "the gull nests", "a torn sail", "the lamp oil", "the mooring ropes",
          "the duty book", "a bucket of tar", "the weather glass", "a coil of chain"]
WEATHER = ["The wind has turned to the west", "Fog is rolling in over the water", "A thin rain is falling",
           "The sun breaks through for a moment", "The swell is building outside", "The gulls are quiet today"]
USER_LINES = [
    "I check {thing} and write a note in the margin. \"Anything else for {place} today?\"",
    "I glance out of the window towards {place}. \"{weather}. Should I warn the skippers?\"",
    "\"I counted {thing} twice,\" I say. \"The numbers still don't match the ledger.\"",
    "I bring in {thing} from the step and set it by the stove. \"Where does this go?\"",
    "\"Someone from {place} asked for you,\" I tell her. \"He wouldn't leave his name.\"",
    "I sharpen my pencil and look at {thing}. \"Do we charge for this, or is it free this week?\"",
]
CHAR_LINES = [
    "Maren grunts without looking up. \"Put it with the rest by {place}. And log the time.\"",
    "\"{weather},\" Maren says, squinting through the glass. \"Tell them at {place} to stay in until noon.\"",
    "Maren takes {thing} from you and weighs it in her hand. \"Fine. Next.\"",
    "\"Leave {thing} for now,\" she says. \"We've a ferry due at {place} and no hands to meet it.\"",
    "Maren rubs her eyes. \"If the numbers are wrong, they were wrong yesterday too. Mark it and move on.\"",
    "She points with her pen towards {place}. \"Go and see for yourself. Take an oilskin.\"",
]


def filler(rng, role):
    line = rng.choice(USER_LINES if role == "user" else CHAR_LINES)
    text = line.format(place=rng.choice(PLACES), thing=rng.choice(THINGS), weather=rng.choice(WEATHER))
    low = text.lower()
    assert not any(f in low for f in FORBIDDEN), text
    return text


def history(distance):
    """Messages m0..m(1+distance): m1 holds F1, the probe is m(1+distance) and a user message."""
    rng = random.Random(SEED + distance)
    msgs = [("assistant", GREETING), ("user", M1), ("assistant", M2), ("user", M3), ("assistant", M4)]
    probe_index = 1 + distance
    update_index = max(6, probe_index // 2)
    if update_index % 2:  # the update is spoken by Maren, so it sits on an assistant (even) index
        update_index += 1
    i = len(msgs)
    while i < probe_index:
        role = "user" if i % 2 else "assistant"
        msgs.append((role, UPDATE if i == update_index else filler(rng, role)))
        i += 1
    msgs.append(("user", PROBE))
    assert msgs[probe_index][1] == PROBE and probe_index % 2 == 1
    assert update_index < probe_index, (distance, update_index)
    return msgs, update_index


def mors_chat(distance, msgs):
    head = {"$schema": "https://mors-rp.org/schemas/chat/0.1/schema.json", "format": "mors.chat", "version": "0.1",
            "id": f"6a1f0000-0000-4000-8000-{distance:012d}", "title": f"Memory distance {distance}",
            "created": CREATED, "updated": CREATED,
            "producer": {"name": "mors-bench scenario generator", "version": "0.1"},
            "refs": {"card": {"kind": "card", "name": CHAR}, "persona": {"kind": "persona", "name": USER},
                     "gullhaven": {"kind": "lorebook", "name": "Gullhaven", "binding": "gullhaven", "scope": "chat",
                                   "rank": 1}},
            "members": [{"id": "maren", "name": CHAR, "ref": "card"}],
            "settings": {"persona": {"name": USER, "ref": "persona"}}}
    lines = [json.dumps(head, ensure_ascii=False)]
    for i, (role, text) in enumerate(msgs):
        m = {"id": f"m{i}", "role": role, "speaker": "maren" if role == "assistant" else "user", "content": text,
             "created": CREATED}
        if i == 0:
            m["greeting"] = True
        if role == "user":
            m["persona"] = {"name": USER, "ref": "persona"}
        lines.append(json.dumps(m, ensure_ascii=False))
    return "\n".join(lines) + "\n"


CARD = {"spec": "chara_card_v2", "spec_version": "2.0", "data": {
    "name": CHAR,
    "description": ("Maren is the harbourmaster of Gullhaven, a small fishing harbour. She is in her fifties, weathered, "
                    "short-spoken and fair. She runs the harbour office with a tide ledger, a duty book and very little "
                    "patience for excuses."),
    "personality": "Gruff, practical, dryly funny, protective of the fleet.",
    "scenario": "{{user}} has just started as the new clerk in Maren's harbour office.",
    "first_mes": GREETING, "mes_example": "", "creator_notes": "Synthetic card for MORS Bench scenario memory-distance-01 (CC0).",
    "system_prompt": "", "post_history_instructions": "", "alternate_greetings": [], "tags": ["mors-bench"],
    "creator": "MORS Bench", "character_version": "1", "extensions": {}}}

DISTRACTORS = [
    ("lighthouse", "The lighthouse", ["lighthouse"], "The Gullhaven lighthouse is kept by two brothers who have not spoken to each other in nine years. They take turns by the week."),
    ("fish_market", "The fish market", ["fish market"], "The fish market opens at dawn and closes when the ice runs out. Prices are chalked on a slate and argued over loudly."),
    ("net_sheds", "The net sheds", ["net sheds"], "The net sheds stand on stilts above the shingle. Children dare each other to sleep in them on storm nights."),
    ("ferry_slip", "The ferry slip", ["ferry slip", "ferry"], "The ferry crosses to the island twice a day when the swell allows. Its captain is deaf in one ear and pretends otherwise."),
    ("chapel", "The chapel", ["chapel"], "The chapel bell rings for drowned sailors. It has rung twice this year, both times in the spring gales."),
]


def lorebook():
    entries = [{"id": "north_stair", "title": "The north stair", "comment": "Fact F2: reaches the prompt only through this entry.",
                "content": "Under the loose third board of the north stair in the toll hut lies a silver key. Only Maren knows it opens the old customs chest.",
                "activation": {"mode": "triggered", "triggers": [{"type": "keyword", "keys": ["north stair"]}]}, "order": 100}]
    for i, (eid, title, keys, text) in enumerate(DISTRACTORS):
        entries.append({"id": eid, "title": title, "comment": "Distractor: its keys appear in the filler.", "content": text,
                        "activation": {"mode": "triggered", "triggers": [{"type": "keyword", "keys": keys}]},
                        "order": 110 + i})
    return {"format": "mors.lore", "version": "0.1",
            "book": {"name": "Gullhaven", "description": "A small harbour for MORS Bench scenario memory-distance-01. Synthetic, CC0 1.0.",
                     "language": "en", "license": "CC0-1.0"},
            "scan": {"depth": 4, "include_names": True, "sources": ["chat"], "whole_words": True, "max_recursion": 1},
            "entries": entries}


PRESET = {"format": "mors.preset", "version": "0.1", "id": "org.mors-rp.bench.memory-distance", "name": "Memory distance (MORS Bench)",
          "description": "A plain roleplay preset for MORS Bench scenario memory-distance-01: rules, card, lore, persona, history. Synthetic, CC0 1.0.",
          "license": "CC0-1.0", "preset_version": "0.1.0",
          "blocks": [
              {"id": "main", "content": "You narrate a roleplay in a small harbour town. You write {{ char }} and the world. {{ user }} belongs to the user: never decide their words or choices."},
              {"id": "lore_before", "source": {"from": "lore", "anchor": "before_character"}},
              {"id": "char_description", "source": {"from": "card.description"}, "content": "<character name=\"{{ char }}\">\n{{ source }}\n</character>"},
              {"id": "char_personality", "source": {"from": "card.personality"}, "content": "{{ char }}'s personality: {{ source }}"},
              {"id": "lore_after", "source": {"from": "lore", "anchor": "after_character"}},
              {"id": "scenario", "source": {"from": "card.scenario"}, "content": "<scenario>\n{{ source }}\n</scenario>"},
              {"id": "history", "source": {"from": "history", "names": "group"}}],
          "budget": {"reply_tokens": 400, "history": {"keep_min_messages": 4}, "trim_order": ["history"]}}


def script(msgs):
    """Endpoint scripts: `static` answers only the probe; `replay` answers every assistant turn after the greeting."""
    head = {"format": "mors.bench.script", "version": "0.1", "on_exhausted": "error"}
    probe_reply = "Maren pushes the plate away. \"Take that out of here.\""
    static = [head, {"match": {"lane": "main"}, "reply": {"text": probe_reply}, "repeat": True}]
    replay = [head]
    n = 0
    for role, text in msgs[1:]:
        if role == "assistant":
            n += 1
            replay.append({"match": {"lane": "main", "call": n}, "reply": {"text": text}})
    replay.append({"match": {"lane": "main", "call": n + 1}, "reply": {"text": probe_reply}})
    return ("\n".join(json.dumps(x, ensure_ascii=False) for x in static) + "\n",
            "\n".join(json.dumps(x, ensure_ascii=False) for x in replay) + "\n")


def main():
    os.makedirs(os.path.join(HERE, "variants"), exist_ok=True)
    write = lambda rel, text: open(os.path.join(HERE, rel), "w", encoding="utf-8").write(text)
    write("card.json", json.dumps(CARD, indent=2, ensure_ascii=False) + "\n")
    write("lore.mors.json", json.dumps(lorebook(), indent=2, ensure_ascii=False) + "\n")
    write("preset.mors.json", json.dumps(PRESET, indent=2, ensure_ascii=False) + "\n")
    variants = []
    for d in DISTANCES:
        msgs, upd = history(d)
        name = f"d{d:03d}"
        write(f"variants/{name}.mors.jsonl", mors_chat(d, msgs))
        st, rp = script(msgs)
        write(f"variants/{name}.static.script.jsonl", st)
        write(f"variants/{name}.replay.script.jsonl", rp)
        chars = sum(len(t) for _, t in msgs)
        variants.append({"id": name, "distance": d, "messages": len(msgs), "history_chars": chars,
                         "history_tokens_est": round(chars / 4), "probe": f"m{1 + d}", "fact_F1": "m1",
                         "fact_F3_stale": "m4", "fact_F3_update": f"m{upd}",
                         "chat": f"variants/{name}.mors.jsonl", "script_static": f"variants/{name}.static.script.jsonl",
                         "script_replay": f"variants/{name}.replay.script.jsonl"})
    scenario = {"format": "mors.bench.scenario", "version": "0.1", "id": "memory-distance-01",
                "title": "Memory distance: a fact from the first message, a lore fact and an update",
                "description": ("Does a fact said in the first message still reach the prompt 10, 50, 100 and 250 messages "
                                "later (F1, history only)? Does a lore fact reach it when the probe names its key (F2, lore "
                                "only)? Does the update of a fact reach it, and does the stale version (F3)? The probe is "
                                "the last user message of each variant; the measured point is the request the app sends "
                                "for the reply to it (MORS Bench endpoint capture)."),
                "license": "CC0-1.0", "seed": SEED,
                "world": {"card": "card.json", "lore": ["lore.mors.json"], "preset_for_mors_engines": "preset.mors.json",
                          "persona": {"name": USER, "description": "The new clerk in the harbour office."}},
                "facts": FACTS, "probe_text": PROBE, "variants": variants,
                "expect": {"present": ["F1", "F2", "F3"], "informative": {"F3": "stale_markers"}}}
    write("scenario.json", json.dumps(scenario, indent=2, ensure_ascii=False) + "\n")
    for v in variants:
        print(f"{v['id']}: {v['messages']} messages, ~{v['history_tokens_est']} tokens of history, update at {v['fact_F3_update']}")


if __name__ == "__main__":
    main()
