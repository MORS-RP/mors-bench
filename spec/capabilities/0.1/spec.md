# MORS Bench Capability Manifest 0.1

Part of **MORS (Measurable Open Roleplay Standard)**.

**Status:** draft for review, 2026-12-27. Not a release or an implementation commitment.  
**Document:** `format: "mors.bench.capabilities"`, `version: "0.1"`.  
**Schemas:** [manifest](../../../schemas/capabilities/0.1/manifest.schema.json), [requirements](../../../schemas/capabilities/0.1/requires.schema.json). Cross-references, such as evidence IDs, are checked by the matcher, not the schemas.  
**Audience:** benchmark authors, adapter maintainers, runner implementers and reviewers.

The key words MUST, MUST NOT, SHOULD and MAY are used as in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

## 1. Purpose

Can we test whether an app puts a fact from the start of a 500-message chat into the next model request? We need a way to play the messages in order and inspect that request. We do not need the app to read a MORS file. If we can only read the reply, we can ask a different question: did the character act on the fact?

A **manifest** describes what one test setup can do and observe. A **case** states what a measurement needs. A **runner** matches the two before running the case. This document defines the manifest, the requirements fragment of a case and their match. It does not define the scenario format, scoring, leaderboards, transport or a certification programme.

**Format independence.** A native case MUST NOT require the subject to implement any MORS format, API, algorithm or conformance profile. The runner may use MORS documents. The subject need never see them. A third party MAY write the manifest. One eligible case is enough to participate in Bench.

## 2. The unit of a claim

- **Subject:** the system being evaluated, including any component that performs work being scored. An app with a memory extension and the same app without it are different setups.
- **Adapter:** the means of controlling the subject and recording observations. It may be software, a manual procedure or both. Direct access needs no separate adapter program.
- **Setup:** one subject build, configuration, adapter revision and operating environment. All positive claims MUST be usable together in this setup. Mutually exclusive modes need separate manifests.
- **Capability:** a named operation or observation available in the setup. It is not a quality score. A retrieval system that returns irrelevant entries can still expose its selections.
- **Evidence:** a record supporting a claim, not the private story or the answer key.

A writer MUST issue a new setup ID when a change can affect eligibility or measured behaviour. A revision of evidence alone MAY retain the setup ID; published runs MUST retain the exact manifest used. A runner MUST NOT combine capabilities from different setups to qualify one run.

### 2.1 Baseline for every case

Before scoring, the runner MUST be able to identify the setup, establish the case's initial conditions, deliver equivalent inputs in order, recognise completion or timeout, obtain the specified observation and repeat the procedure. Repeating a procedure does not imply identical outputs.

The runner MUST check for cross-run contamination according to the case. A case about persistent memory may prescribe shared state; other runs MUST NOT inherit it. Unknown isolation cannot be treated as verified isolation. A case MUST name any required mechanism, such as `session.isolate`, in its requirements. Static inspection need not create a chat.

### 2.2 Adapter boundary

An adapter MAY translate representations, operate the public UI, supply scripted replies where permitted, collect requests at a controlled endpoint and normalise observations without changing their meaning. It MUST document lossy mappings. A loss affecting the measured task invalidates that mapping for the case.

The adapter MUST NOT perform the selection, recall, summarisation or repair under test, leak future events or expected answers, silently retry poor results or change settings in response to scores. A component that does such substantive work legitimately MUST be included in the subject and its costs counted. Leaking an answer key is never permitted.

Giving a memory extractor raw dialogue and giving another a pre-extracted fact are not equivalent. Cases MUST distinguish raw events, declared facts and configured rules. An adapter may convert a declared fact into a document; it cannot add a trigger inferred from a hidden probe.

## 3. Document

One UTF-8 JSON object. Duplicate member names are invalid at every depth. Member names and values are case-sensitive. No coercion. A string described as text MUST contain a non-whitespace character. Integers here are in 0..9007199254740991. Arrays described as sets have unique members and no significant order. Objects are closed except for the maps and extension points specified below.

| Member | Presence | Meaning |
|---|---|---|
| `format` | required | Exactly `"mors.bench.capabilities"` |
| `version` | required | Exactly the string `"0.1"` |
| `setup_id` | required | Text identifying this setup within the writer's records |
| `subject` | required | Object: required text `name`, `build`; optional text `components` describing bundled additions |
| `configuration` | required | Text: reproducible settings or a stable reference; name any settings inaccessible to the operator |
| `adapter` | required | Object: required text `name`, `revision` and nonempty set `methods` (§3.1) |
| `capabilities` | required | Nonempty map from §5 identifiers to §4 claims |
| `limits` | optional | Map of fixed bounds, §4.2; default empty |
| `evidence` | optional | Map of local IDs to records, §4.1; default empty |
| `notes` | optional | Text for reviewers, never an executable condition |
| `extensions` | optional | Object keyed by reverse-domain names, opaque JSON values |

A reader checks `format` and `version` before any other rule. If `format` is exactly `"mors.bench.capabilities"` and `version` is a string other than `"0.1"`, the document belongs to another version: report `unsupported_version` and apply no other rule of this document. A missing or different `format`, or a missing or non-string `version`, makes the document invalid.

For a hosted service without a build number, `build` MUST identify the offered service variant and UTC observation date, for example `hosted-standard@2026-12-27`. That does not assert that the service remained unchanged. Record model choices, background workers, relevant resource settings and environment in `configuration` or its referenced record. References MUST be resolvable by the reviewer, not necessarily public.

### 3.1 Integration methods

Allowed methods: `direct`, `api`, `plugin`, `library`, `file`, `endpoint`, `ui`, `manual`. Use `direct` for a built-in runner. Use `manual` with a revisioned procedure, not a claim that an operator could figure it out. Methods confer no capabilities on their own.

## 4. Claims

A claim is an object with required `status` and optional `via`, `evidence` and `note`. A missing capability is equivalent to `{"status":"unknown"}`. An `unknown` claim MAY carry a `note`, for example "Not tested yet". No claim implies another.

| `status` | Meaning |
|---|---|
| `available` | The whole operation or observation is available as defined, within the declared bounds |
| `partial` | A known restriction changes the operation or observation; explain in `note` |
| `unsupported` | The setup is known not to provide the operation |
| `unobservable` | The relevant observation cannot be obtained; this says nothing about the underlying behaviour |
| `unknown` | Not established |
| `not_applicable` | The concept does not apply to this setup; explain in `note` |

For `available` and `partial`, `via` is REQUIRED: `native` (exposed by the subject), `translated` (equivalent mapping) or `external` (provided by the test environment). Otherwise `via` MUST be absent. `note` is text. `evidence` is a nonempty set of IDs in this document's evidence map. Dangling IDs are invalid. Notes MUST NOT narrow an `available` claim; use a limit or `partial`.

A setup that exposes only ten of the last twenty selections is partial for selection history. A setup that reports a complete empty selection has observed zero selections. An absent report is not an empty selection.

### 4.1 Evidence

An evidence ID matches `^[a-z][a-z0-9_-]*$`. Each record has exactly three text members: `kind` (`declaration`, `probe` or `review`), `by` (responsible party) and `ref` (stable record locator). One record may cover several claims. A probe records an executed check. A review names the reviewer and procedure. Independence MUST NOT be inferred from the word `review`.

Evidence is optional for discovery. For a scored run the runner MUST verify the selected claims against this setup, by preflight or applicable recorded checks, and retain the checks with the run. An unverified declaration alone is insufficient. A manifest is not proof of a result.

### 4.2 Limits

Each bound is an integer maximum inclusive, or `null` for unknown. Missing and null are equivalent. Zero means zero, never unlimited. A maximum describes supported input capacity, not successful recall. No bound implies a control knob.

| Key | Unit and boundary |
|---|---|
| `history_messages` | Sequential user and assistant messages accepted in one session, excluding system instructions and the probe; not simultaneous context capacity |
| `lore_entries` | Distinct supplied knowledge units accepted together before selection |
| `context_tokens` | Maximum combined input and reserved output tokens for the main generation |
| `participants` | Simultaneous named characters, excluding the user |
| `token_counter` | Exception: text identifying the counter and revision, REQUIRED for a numeric `context_tokens`; absent otherwise |

Counters are compared as exact strings, and a runner MUST NOT compare token bounds across different counters. Writers SHOULD name a counter as `<family>:<name>`, adding `@<revision>` where the counter has revisions, for example `tiktoken:o200k_base` or `hf:<repository>@<revision>`. If a setup can take 200 entries only at a shorter history length, it MUST NOT advertise both maxima as jointly usable. Publish separate configurations or use conservative joint bounds.

## 5. Initial capability registry

Each backticked identifier is a separate claim. A control means the runner can perform the named operation, not merely that an app has a related feature. An observation means the runner can obtain the complete named record for the case's relevant steps. An empty record is allowed. No capability promises correct behaviour.

### 5.1 Sessions and inputs

| Identifier | Contract |
|---|---|
| `session.create` | Start a fresh session |
| `session.reset` | Return to declared initial conditions |
| `session.isolate` | Prevent unintended cross-run reads and writes, including shared memory |
| `session.save`, `session.restore` | Persist a session; resume a persisted session, respectively |
| `session.clone`, `session.restart` | Make an independent copy; restart the host, respectively |
| `input.character`, `input.persona`, `input.scenario`, `input.greeting` | Supply character description, user description, world setup or opening message, respectively |
| `input.lore` | Supply individually distinguishable knowledge units, without requiring keywords |
| `input.history` | Import an existing history; does not imply replay |
| `input.preset`, `input.state`, `input.memory` | Supply assembly instructions, initial structured values or pre-existing memories |
| `input.group`, `input.documents` | Configure multiple characters; supply source documents, respectively |

### 5.2 Events and generation

| Identifier | Contract |
|---|---|
| `turn.user` | Submit one user event through normal processing |
| `turn.assistant` | Commit a prescribed assistant reply through normal post-reply processing, including memory hooks |
| `turn.generate` | Trigger an ordinary generation |
| `turn.continue`, `turn.regenerate`, `turn.swipe` | Extend a reply, request a replacement, select an existing alternative |
| `turn.edit`, `turn.delete`, `turn.branch` | Edit a message, delete a message, fork at a chosen message |
| `turn.speaker`, `turn.reprocess` | Select the next speaker; explicitly reprocess a message |
| `turn.settle` | Establish that work relevant to the next checkpoint has finished, including synchronous completion; a fixed sleep alone does not qualify |
| `turn.preview` | Assemble without generation or durable side effects |
| `model.select`, `model.endpoint` | Choose the main model; route its calls to a controlled endpoint |
| `model.parameters`, `model.seed` | Set sampling parameters; set a seed without promising identical replies |
| `model.scripted` | Supply prescribed main-model outputs through the normal generation path |
| `model.auxiliary`, `model.auxiliary_scripted` | Configure helper models; supply prescribed helper outputs |

### 5.3 Budgets and observations

| Identifier | Contract |
|---|---|
| `budget.context`, `budget.response` | Set total context or reserved reply tokens |
| `budget.lore`, `budget.memory` | Set a token ceiling for admitted lore or retrieved memory |
| `budget.calls`, `budget.time` | Cap helper calls per step or elapsed milliseconds per step |
| `observe.prompt` | Inspect the assembled message sequence before provider adaptation |
| `observe.request` | Inspect the actual outgoing generation payload after adaptation, excluding credentials |
| `observe.model_input` | Inspect the final ordered model input after server templating and truncation |
| `observe.origins`, `observe.truncation` | Attribute assembled spans to sources; identify discarded history |
| `observe.lore_candidates`, `observe.lore_selected`, `observe.lore_delivered` | Identify units considered, admitted or present in assembly, respectively |
| `observe.rejections` | Obtain recorded reasons for exclusion, not guesses from absence |
| `observe.memory`, `observe.memory_reads`, `observe.memory_writes` | Inspect stored memories, retrieval events or mutations, including removals |
| `observe.summaries`, `observe.state`, `observe.state_changes` | Inspect summaries, structured snapshots or changes per event |
| `observe.raw_reply`, `observe.stored_reply`, `observe.reply` | Inspect returned model text, persisted text or user-visible reply, respectively |
| `observe.auxiliary` | Observe helper calls and results independently of main generation |
| `observe.latency` | Measure elapsed time between the case's stated boundaries |
| `observe.model_calls`, `observe.token_usage`, `observe.cost` | Count all model calls, account for input and output tokens, or account for monetary charges, including helpers |
| `observe.errors` | Record errors, timeouts and retries visible at the declared interface |

The registry is intentionally finite. An application may expose any subset. Fifteen identifiers have contracts exercised by the first Bench cases and are **tested in 0.1**: `session.create`, `session.isolate`, `input.character`, `input.lore`, `input.history`, `turn.user`, `turn.assistant`, `turn.generate`, `turn.settle`, `model.endpoint`, `model.scripted`, `budget.context`, `observe.request`, `observe.reply` and `observe.latency`. The others are **provisional**: valid in manifests and cases, but a later revision of this document MAY sharpen their contracts. A published run records the manifest it used, including its version (§9). A request capture is not proof of model input. A [MORS Trace 0.3](https://docs.mors-rp.org/spec/trace/0.3/) may supply observations, but its `producer.capabilities` describes trace vocabulary, not this manifest. A [MORS Chat 0.1](https://docs.mors-rp.org/spec/chat/0.1/) import alone does not establish event processing. A [Lore evaluation claim](https://docs.mors-rp.org/spec/lore/0.1/) does not establish delivery.

## 6. Matching a case

The case supplies a `requires` object. This is a fragment, not a second manifest. Its only members are:

- `all`: nonempty set of capability IDs, all required.
- `any_of`: nonempty array of nonempty sets of IDs. The sets are joined by AND: at least one ID in **each** set is required.
- `paths`: nonempty array of nonempty sets of IDs, the alternative ways to run the case. At least one **whole** set is required. Earlier paths are preferred among satisfied ones.
- `minimum`: nonempty object of lower bounds using §4.2 keys: integers, and `token_counter` as text. `token_counter` is REQUIRED with `context_tokens` and absent otherwise. A minimum of 8192 means capacity at least 8192, not a run configured to 8192.

All members are optional but at least one capability clause (`all`, `any_of` or `paths`) is required. All present clauses are joined by AND. A case MAY list an `optional` set of IDs beside `requires`; it never affects admission. A case MUST specify any exact operating settings and how to verify them in its procedure. Manifest matching alone cannot establish them.

### 6.1 Deterministic decisions

1. Apply the version rule of §3 to the manifest, then validate both inputs. Malformed input gives `invalid`, not a score. An unsupported document version gives `unsupported_version`; do not guess its semantics.
2. For each ID assign **yes** to available, **no** to unsupported, unobservable or not_applicable, and **unknown** to partial or unknown. A partial claim cannot qualify by reading its note. Use a narrower case with a defined capability or a newly verified setup.
3. A numeric minimum is yes if met, no if lower, unknown if missing or null. A `context_tokens` minimum is unknown unless the manifest's `token_counter` is the same string as the case's.
4. AND is no if any operand is no, yes if all are yes, otherwise unknown. OR is yes if any operand is yes, no if all are no, otherwise unknown. Evaluate §6 with these rules.
5. Return `eligible` for yes, `ineligible` for no, `unresolved` for unknown. Record blocking IDs, statuses and unmet bounds. Blockers are the IDs and bounds whose value equals the decision's, no for `ineligible` and unknown for `unresolved`, found by descending only through clauses, `any_of` sets and paths with that same value. For an eligible case record the first satisfied path and, for each `any_of` set, its first available ID in UTF-16 code unit order. Path indices start at zero.
6. Run §2.1 and §4.1 checks before scoring. If a selected operation is unavailable, stop, correct the setup record and rematch. Do not substitute a weaker observation mid-run. Operational failure during a valid attempt belongs in the run report, not a retroactive exclusion.

Alternative paths MUST measure the same thing at the same boundary. A case MUST NOT treat `observe.reply` as an alternative to `observe.request` for request delivery. A separate behavioural case can use the reply. Eligibility does not imply comparability: compare like procedures, settings, observation points and case subsets. Report coverage separately.

### 6.2 Extensions and errors

Unknown ordinary fields, misspelled registry IDs and unknown enum values are invalid. Private IDs of the form `x.<owner>.<name>` are permitted, where owner and name each match `[a-z][a-z0-9_]*`. A runner without the definition MUST evaluate such an ID as unknown even when claimed available. Opaque `extensions` never change core semantics. Readers SHOULD identify the failing member path and reason.

## 7. Worked example: a frontend with no MORS support

The following fictional local app is driven by an operator, with its main model routed to a controlled endpoint on the same machine. The endpoint supplies the main model's replies. It does not choose memories. The app exposes no memory log.

```json
{
  "format": "mors.bench.capabilities",
  "version": "0.1",
  "setup_id": "harbour-local-01",
  "subject": {"name": "Harbour Example", "build": "2.4.1"},
  "configuration": "Disposable local profile per run; default retrieval; synchronous updates; main model routed to a scripted endpoint on 127.0.0.1; no helpers; internal ranking settings unavailable.",
  "adapter": {"name": "Harbour lab procedure", "revision": "1", "methods": ["manual", "endpoint"]},
  "capabilities": {
    "session.create": {"status": "available", "via": "native"},
    "session.isolate": {"status": "available", "via": "external"},
    "turn.user": {"status": "available", "via": "native"},
    "turn.generate": {"status": "available", "via": "native"},
    "turn.settle": {"status": "available", "via": "native"},
    "turn.assistant": {"status": "unsupported"},
    "model.scripted": {"status": "available", "via": "external"},
    "observe.request": {"status": "available", "via": "external", "evidence": ["capture"]},
    "observe.memory": {"status": "unobservable"},
    "observe.reply": {"status": "available", "via": "native"}
  },
  "limits": {"history_messages": 500, "lore_entries": null},
  "evidence": {
    "capture": {"kind": "probe", "by": "Example lab", "ref": "lab:harbour-local-01/preflight/1"}
  }
}
```

**Case fragment: request delivery after 500 messages.** Play 250 user/assistant pairs, settling after each pair. Put the fact in message 1. Submit a probe as message 501, generate and inspect its outbound request. Do not count a scripted reply as recall. A direct assistant commit is an alternative only if it reproduces all case-relevant effects of generation. Otherwise the author MUST require scripted generation alone.

```json
{
  "requires": {
    "all": ["session.create", "session.isolate", "turn.user", "turn.generate", "turn.settle", "observe.request"],
    "paths": [["turn.assistant"], ["turn.generate", "model.scripted"]],
    "minimum": {"history_messages": 500}
  },
  "optional": ["observe.memory"]
}
```

**Result:** eligible, path 1. The test measures presence in the outbound request, not how the fact was stored. Neither history import nor a MORS trace is required. If the fact remains in raw history, success is still delivery, not proof of retrieval.

### 7.1 Minimal black-box example

```json
{
  "format": "mors.bench.capabilities",
  "version": "0.1",
  "setup_id": "glass-01",
  "subject": {"name": "Glass Example", "build": "2.1"},
  "configuration": "Fresh local profile per run, offline defaults, bundled model, no shared memory.",
  "adapter": {"name": "Operator protocol", "revision": "3", "methods": ["manual"]},
  "capabilities": {
    "session.create": {"status": "available", "via": "native"},
    "session.isolate": {"status": "available", "via": "external"},
    "turn.user": {"status": "available", "via": "native"},
    "turn.generate": {"status": "available", "via": "native"},
    "observe.reply": {"status": "available", "via": "native"},
    "observe.request": {"status": "unobservable"}
  }
}
```

Glass is ineligible for §7 because the request is unobservable. It is eligible for a fresh-session behavioural case requiring only its five available claims. A missing memory report is neither evidence of forgetting nor a zero score.

## 8. Conformance examples for matchers

Use §7 unless stated otherwise. Changes are independent. The expected decisions are normative for this draft. Each row is also a file in [`tests/capabilities/0.1/`](../../../tests/capabilities/0.1/) with the full manifest, the case fragment and the expected result, including the selected path, the `any_of` record, blockers and the §9.1 status where they apply.

| ID | Input or single change | Expected |
|---|---|---|
| M01 | Unchanged | eligible, path 1 |
| M02 | Remove optional memory claim | eligible, path 1 |
| M03 | Change history maximum to 499 | ineligible |
| M04 | Change history maximum to null | unresolved |
| M05 | Remove request claim | unresolved |
| M06 | Replace request claim with unobservable | ineligible |
| M07 | Replace settle claim with partial, via native, note “No completion signal” | unresolved |
| M08 | Make assistant commit available via native | eligible, path 0 |
| M09 | Remove evidence record but keep its reference | invalid |
| M10 | Change version to string 0.2 | unsupported_version |
| M11 | Use §7.1 with §7 case | ineligible, not unresolved |
| M12 | Replace requirements with any_of groups [turn.user, turn.assistant] and [observe.memory, observe.reply] | eligible |
| M13 | As M12 but remove observe.reply from the second group | ineligible |
| M14 | Add required private ID x.lab.clock without a known definition | unresolved |
| M15 | Add context maximum 8192 with counter A; require 4096 with counter B | unresolved |
| M16 | Replace paths with an array containing an empty set | invalid |
| M17 | Change version to the number 0.1 | invalid |
| M18 | Require context_tokens 4096 without a counter | invalid |
| M19 | Add context maximum 8192 with counter A; require 4096 with counter A | eligible, path 1 |
| M20 | Replace request claim with unknown, note “Not tested yet” | unresolved |
| M21 | Replace request claim with unknown, via external | invalid |

A conforming writer MUST satisfy §§2–5. A conforming matcher MUST implement §§3–6 and match the table. A conforming operator MUST enforce the baseline, adapter boundary, verification and reporting rules. None of these claims certifies the subject.

## 9. Reporting and privacy

A run report MUST identify the setup and manifest snapshot, case revision, selected path and capabilities, input mapping, actual operating conditions, observation boundary, evidence checks and any deviations. Report admission separately from execution and score. Do not count missing observations as failed recalls or exclude engine errors as missing support. Publish denominators and exclusions. Distinguish measured, estimated and unknown costs.

Use synthetic scenarios by default. Manifests and shared evidence MUST NOT contain credentials, session tokens, connection secrets or private chat text. Use scoped record references, not embedded request dumps. Treat identifiers, notes, component names and numeric state as potentially sensitive. A reader MUST NOT execute instructions or automatically fetch references from a manifest.

### 9.1 Admission statuses

A report that gives each case a single status MUST derive it from the admission decision, never from a score. `invalid` gives INVALID. `unsupported_version` and `unresolved` give NOT_RUN, with the blocking IDs and bounds. `ineligible` gives UNSUPPORTED if any blocker is `unsupported` or an unmet bound, otherwise UNOBSERVABLE if any blocker is `unobservable`, otherwise NOT_APPLICABLE. Statuses of admitted runs, such as PASS, FAIL, TIMEOUT or ENGINE_ERROR, belong to the run report format.

## 10. Questions for review (non-normative)

- Should the first runner support separate limits per path, or keep the one-setup rule until a real adapter needs them?
- Which preflight checks can be shared between labs without distributing raw conversations?
- Should a later registry separate memory additions, updates and deletions once two adapters expose those events independently?
- Which live benchmarks can compare hosted builds when the operator cannot pin a model revision?
- How can a hosted service reach a controlled endpoint without exposing that endpoint to the network, and does the tunnel become part of the setup?
- Which provisional identifiers should be sharpened next, once a second adapter exposes them?
