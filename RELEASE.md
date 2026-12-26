# Endpoint release checklist

The local release candidate is `@mors-rp/bench-endpoint@0.1.0`. The workspace root stays private.

1. Review the diff, JSONL schemas, client tests and [SillyTavern notes](packages/endpoint/NOTES.md). Use DCO sign-off on every commit. Never force-push.
2. Run `npm ci`, `npm test`, `npm run test:bun` and `npm run test:package`. The last command builds and tests the installable tarball under `artifacts/`. Keep captured sessions and private test data out of the release.
3. For an authorized release from the public `MORS-RP/mors-bench` repository, configure a stage-only `NPM_TOKEN` secret. The tag must match the package version, e.g. `endpoint-v0.1.0`. The workflow runs verification before it hands a tested tarball to the separate staging job.
4. Mysha reviews the staged version, provenance and contents on npm and approves it with 2FA. The workflow never runs a direct publish. If anything changes, repeat the review on a new version and tag.

Local packing does not create a remote repository, tag a release or stage anything on npm.
