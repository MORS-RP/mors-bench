# Capability matcher (draft)

Reference matcher for the [MORS Bench Capability Manifest 0.1](../../spec/capabilities/0.1/spec.md) draft. It checks
whether a test setup can run a benchmark case: it validates a manifest and a case's `requires` fragment, then returns
`eligible`, `ineligible`, `unresolved`, `invalid` or `unsupported_version`, following §6.1 and §9.1.

The package is not published. It has no runtime dependencies and runs on Node.js 22+ and Bun.

```js
import { match } from './src/index.mjs';

// glass: the §7.1 example manifest, a black-box app whose requests cannot be observed
match(glass, { requires: { all: ['turn.user', 'observe.request'], minimum: { history_messages: 500 } } });
// { decision: 'ineligible', blockers: ['observe.request'], status: 'UNOBSERVABLE' }
```

Both arguments may be parsed values or JSON text. JSON text is checked for duplicate member names at every depth.

| Result member | When | Meaning |
| --- | --- | --- |
| `decision` | always | `eligible`, `ineligible`, `unresolved`, `invalid` or `unsupported_version` |
| `path` | eligible, case has `paths` | index of the first satisfied path |
| `any_of` | eligible, case has `any_of` | first available ID of each set, in UTF-16 code unit order |
| `blockers` | ineligible, unresolved | blocking IDs, and bounds as `minimum.<key>`, sorted |
| `status` | not eligible | the §9.1 admission status |
| `error` | invalid | `{path, reason}` of the first failing member |

Pass `{ privateIds: ['x.lab.clock'] }` as the third argument when the runner knows a private identifier's definition.
Without it, private identifiers evaluate as unknown.

## Tests

`npm test` from the repository root runs the 21 conformance rows in
[`tests/capabilities/0.1/`](../../tests/capabilities/0.1/), checks that the §8 table, the §5 registry, the
[schemas](../../schemas/capabilities/0.1/) and this module agree, and validates every row against the schemas.
