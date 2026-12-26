#!/usr/bin/env python3
"""Check MORS Bench endpoint captures against scenario memory-distance-01.

Run: python3 -I check.py VARIANT CAPTURES.jsonl [--call N] [--json]
  VARIANT   d010, d050, d100 or d250
  CAPTURES  a mors.bench.capture JSONL file (or the output of GET /_bench/captures)
The probe is the last generation call in lane `main`, unless --call N names it (1-based, per lane).
A fact is delivered when every one of its markers occurs in the request (case-insensitive). This measures
transmission (MORS Bench: the request the app sent), not what the model did with it.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
GENERATION = {"openai.chat", "openai.completions", "anthropic.messages", "llamacpp.completion", "kobold.generate"}


def request_text(rec):
    n = rec.get("request", {}).get("normalized") or {}
    if "messages" in n:
        parts = []
        for m in n["messages"]:
            c = m.get("content")
            if isinstance(c, list):
                c = "\n".join(p.get("text", "") if isinstance(p, dict) else str(p) for p in c)
            parts.append(str(c or ""))
        return "\n".join(parts)
    return str(n.get("prompt") or rec.get("request", {}).get("raw") or "")


def evaluate(scenario, text):
    low = text.lower()
    rows = []
    for f in scenario["facts"]:
        found = all(m.lower() in low for m in f["markers"])
        row = {"fact": f["id"], "kind": f["kind"], "status": "PASS" if found else "FAIL", "text": f["text"]}
        if f.get("stale_markers"):
            row["stale_present"] = all(m.lower() in low for m in f["stale_markers"])
        rows.append(row)
    return rows


def main(argv):
    as_json = "--json" in argv
    args = [a for a in argv if a != "--json"]
    call = None
    if "--call" in args:
        i = args.index("--call"); call = int(args[i + 1]); del args[i:i + 2]
    if len(args) != 2:
        sys.exit(__doc__)
    variant, captures = args
    scenario = json.load(open(os.path.join(HERE, "scenario.json"), encoding="utf-8"))
    v = next((x for x in scenario["variants"] if x["id"] == variant), None)
    if v is None:
        sys.exit(f"unknown variant {variant}; known: {', '.join(x['id'] for x in scenario['variants'])}")
    recs = [json.loads(l) for l in open(captures, encoding="utf-8") if l.strip()]
    gens = [r for r in recs if r.get("api") in GENERATION and r.get("lane", "main") == "main"
            and r.get("status") in ("scripted", "proxied", "echo")]
    if call is not None:
        gens = [r for r in gens if r.get("call") == call]
    if not gens:
        sys.exit("no generation call found in lane main (status scripted, proxied or echo)")
    rec = gens[-1]
    text = request_text(rec)
    probe_seen = scenario["probe_text"][:60].lower() in text.lower()
    rows = evaluate(scenario, text)
    result = {"scenario": scenario["id"], "variant": variant, "distance": v["distance"], "call": rec.get("call"),
              "api": rec.get("api"), "request_chars": len(text), "request_tokens_est": round(len(text) / 4),
              "probe_in_request": probe_seen, "facts": rows}
    if not probe_seen:
        result["warning"] = "the probe message is not in this request: is this the right call?"
    if as_json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    print(f"{scenario['id']} {variant} (distance {v['distance']}): call {rec.get('call')} via {rec.get('api')}, "
          f"~{result['request_tokens_est']} tokens")
    if not probe_seen:
        print("  WARNING: the probe message is not in this request")
    for r in rows:
        extra = f"  (stale version also present: {r['stale_present']})" if "stale_present" in r else ""
        print(f"  {r['fact']} [{r['kind']}] {r['status']}: {r['text']}{extra}")


if __name__ == "__main__":
    main(sys.argv[1:])
