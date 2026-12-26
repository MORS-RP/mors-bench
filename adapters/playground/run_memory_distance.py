#!/usr/bin/env python3
"""Run scenario memory-distance-01 with the MORS Playground engine (github.com/MORS-RP/mors-playground) as the app under
test, through the MORS Bench endpoint: the engine assembles the request for the probe, sends it to the endpoint as an
OpenAI client, and the check reads the endpoint's capture. Run it with the Playground's Python environment:

  python3 -I adapters/playground/run_memory_distance.py PATH/TO/mors-playground/space http://127.0.0.1:8642

Start the endpoint first (npm run serve -- --script scenarios/memory-distance-01/variants/d010.static.script.jsonl).
"""
import importlib.util
import json
import os
import sys
import urllib.request

SCEN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scenarios", "memory-distance-01")
LIMITS = [1000, 2000, 4000, 8000]


def post(url, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return r.read().decode()


def main(pg, endpoint):
    sys.path.insert(0, pg)
    from mors_play.engine import Session
    spec = importlib.util.spec_from_file_location("check", os.path.join(SCEN, "check.py"))
    check = importlib.util.module_from_spec(spec); spec.loader.exec_module(check)
    scenario = json.load(open(os.path.join(SCEN, "scenario.json"), encoding="utf-8"))
    card = json.load(open(os.path.join(SCEN, "card.json"), encoding="utf-8"))["data"]

    class Demo:
        preset_raw = json.load(open(os.path.join(SCEN, "preset.mors.json"), encoding="utf-8"))
        card_ = {k: card[k] for k in ("name", "description", "personality", "scenario")}
        greeting = card["first_mes"]
        persona = scenario["world"]["persona"]
        books = [{"binding": "gullhaven", "rank": 0, "kind": "chat",
                  "book": json.load(open(os.path.join(SCEN, "lore.mors.json"), encoding="utf-8"))}]
    Demo.card = Demo.card_
    results = []
    for v in scenario["variants"]:
        lines = [json.loads(l) for l in open(os.path.join(SCEN, v["chat"]), encoding="utf-8")][1:]
        hist = []
        for m in lines:
            h = {"id": m["id"], "role": m["role"], "name": card["name"] if m["role"] == "assistant" else Demo.persona["name"],
                 "content": m["content"]}
            if m.get("greeting"):
                h["kind"] = "greeting"
            hist.append(h)
        for limit in LIMITS:
            s = Session(demo=Demo(), context_limit=limit)
            s.history = hist
            s.counter = len(hist)
            A = s.prepare(seed=1)["A"]
            name = f"{v['id']}-{limit}"
            post(endpoint + "/_bench/session", {"name": name})
            post(endpoint + "/v1/chat/completions", {"model": "bench-main",
                 "messages": [{"role": m["role"], "content": m["content"]} for m in A.messages]})
            with urllib.request.urlopen(endpoint + "/_bench/captures?session=" + name) as r:
                recs = [json.loads(l) for l in r.read().decode().splitlines() if l.strip()]
            rec = [x for x in recs if x.get("api") == "openai.chat"][-1]
            text = check.request_text(rec)
            rows = check.evaluate(scenario, text)
            results.append({"variant": v["id"], "distance": v["distance"], "limit": limit,
                            "tokens_est": round(len(text) / 4), "probe": scenario["probe_text"][:60].lower() in text.lower(),
                            **{r["fact"]: r["status"] for r in rows},
                            "F3_stale": next(r["stale_present"] for r in rows if r["fact"] == "F3")})
    print("distance  limit  request~tok  F1(history)  F2(lore)  F3 update  F3 stale-too  probe")
    for r in results:
        print(f"{r['distance']:>8}  {r['limit']:>5}  {r['tokens_est']:>11}  {r['F1']:>11}  {r['F2']:>8}  {r['F3']:>9}  "
              f"{str(r['F3_stale']):>12}  {r['probe']}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
