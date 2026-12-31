# Creator Lab release checklist

The root workspace stays private. The five packages below make up a Creator Lab release. The endpoint follows its own checklist at the end of this file. The contest package installs the other four through its dependencies. Consumers need only `@mors-rp/bench-contest` for the organizer.

| Review order | Package | Version | Git tag |
| --- | --- | --- | --- |
| 1 | `@mors-rp/bench-runner` | 0.2.2 | `bench-runner-v0.2.2` |
| 2 | `@mors-rp/bench-metrics` | 0.5.0 | `bench-metrics-v0.5.0` |
| 3 | `@mors-rp/bench-report` | 0.9.0 | `bench-report-v0.9.0` |
| 4 | `@mors-rp/bench-judge` | 0.9.0 | `bench-judge-v0.9.0` |
| 5 | `@mors-rp/bench-contest` | 0.21.0 | `bench-contest-v0.21.0` |

The Long Context Challenge release stages only Report 0.9.0 and Contest 0.21.0. Approve Report first because Contest pins that version. Runner 0.2.2, Metrics 0.5.0 and Judge 0.9.0 are already published. Judge keeps its original exact dependencies on Metrics 0.3.2 and Report 0.5.0.

The challenge runs a separate scene at both window sizes. Tests cover resume, journal integrity, partial comparisons, report privacy and isolation between entries. Only scored turns enter blind review, coverage totals and standings.

## Local preparation

From a clean checkout with Node 24, npm 11.19.1, Bun 1.5.0, Git and tar, run `npm ci --ignore-scripts` and `npm run release:check`. The latter runs the Node and Bun suites, tests packed CLIs in a temporary project and compares each Creator Lab archive to its package metadata, tracked assets and compiler output. Review `artifacts/creator-lab/manifest.json` and `SHA256SUMS` alongside the five tarballs. Keep private captures, workspaces, credentials and host assets outside the release. Use DCO sign-off for every commit.

For a local tag-matching check, run `node scripts/verify-lab-release.mjs bench-runner-v0.2.2`. It copies the selected package and checksum under `artifacts/bench-runner-v0.2.2`. This command never creates a tag or contacts npm. A tarball can also be inspected with `npm stage publish --dry-run --offline --access public --ignore-scripts ./artifacts/creator-lab/mors-rp-bench-runner-0.2.2.tgz`. This rehearsal does not check registry availability, credentials or provenance.

## Staging after explicit release authorization

1. Review the clean source and its history before sending it to the public repository. Verify that the target versions are still available and the internal dependency pins match. Use a granular `NPM_TOKEN` with scope permissions for these packages and no 2FA bypass. Keep it in the staging job's GitHub Actions secret. Configure npm to require human approval.
2. An authorized push of one matching tag in public `MORS-RP/mors-bench` selects one package. Ordinary branches, pull requests and manual workflow runs cannot stage. Wait for checks on Node 22 and 24, the Bun suite, and the packed CLI tests. The staging job verifies the selected archive's SHA-256, then sends that exact file with provenance for [npm staged publishing](https://docs.npmjs.com/cli/v11/commands/npm-stage/). It has no approval step.
3. Mysha reviews the staged archive, version, provenance and **CI** checksum on npm before approving with 2FA. Approval makes that version public. Check that the approved dependency installs before approving its dependents in the order above. If a candidate changes, update the version, dependency pins, lockfile and tag. Never move a release tag, force-push or approve a mismatched artifact.
4. After the last approval, verify a fresh install with only the contest package, start `mors-creator-lab` and check the local catalog. Keep contest files and the host's connection key outside application builds.

## Endpoint release checklist

The local release candidate is `@mors-rp/bench-endpoint@0.1.0`. The workspace root stays private.

1. Review the diff, JSONL schemas, client tests and [SillyTavern notes](packages/endpoint/NOTES.md). Use DCO sign-off on every commit. Never force-push.
2. Run `npm ci`, `npm test`, `npm run test:bun` and `npm run test:package`. The last command builds and tests the installable tarball under `artifacts/`. Keep captured sessions and private test data out of the release.
3. For an authorized release from the public `MORS-RP/mors-bench` repository, configure a stage-only `NPM_TOKEN` secret. The tag must match the package version, e.g. `endpoint-v0.1.0`. The workflow runs verification before it hands a tested tarball to the separate staging job.
4. Mysha reviews the staged version, provenance and contents on npm and approves it with 2FA. The workflow never runs a direct publish. If anything changes, repeat the review on a new version and tag.

Local packing does not create a remote repository, tag a release or stage anything on npm.
