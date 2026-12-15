# Full Orbit offline rehearsal · 15 December 2026

## Decision

Local replay passed. Independent distribution and a second computer remain unverified. T018 stays open. The release operator needs a separate authenticated channel and an independent reviewer with a disconnected computer. No external invitations, hosted provider run, new checkout or publication occurred. See the [baseline](full-orbit-baseline.md) and [distribution protocol](distribution.md).

## Reproduction

1. Use the [pinned setup](../../specs/verify-music-licenses/quickstart.md). Run pnpm demo -Check -Port 5307 and then pnpm demo. Both ran here. Open the guided comparison from Examples. Play both tracks, check the licenses and expand each transaction. Download the matching report, change the campaign and repeat.
2. For a separate check use Offline example files. Save the two WAVs, both briefs, example policy and validators, offline verifier and checksum lists. Authenticate the lists outside the delivery channel. Compare each saved file with Get-FileHash -Algorithm SHA256 before opening it. Keep the original filenames. The example list also covers individual synthesized parts, separate proofs, backup, stripped WAV and cut.
3. Disconnect and open verifier.html in a fresh Chromium profile. Choose the two masters, sample policy, validators and brief A. Switch to B and repeat. For a negative control use fixtures/tampered/sample.wav under A. For a real campaign obtain the brief and policy independently. Never promote example trust into a personal review.

## Evidence on this host

The local preview served 14 allowlisted example files and five downloads. Compared both downloaded manifests with a second build directory on the same Windows host. All 17 payload digests matched. This detects accidental drift but cannot authenticate the publisher. Opened the downloaded verifier in a fresh offline Chromium context, observed no HTTP requests, saved both passing PDFs and rejected the altered sample. The automated guided test also parsed each PDF for the expected campaign ID, transaction hash, scope and transfers.

| Input | Campaign A | Campaign B | Historical settlement |
|---|---|---|---|
| Master A | Pass | Fail | Three matched payouts, ledger 6249523 |
| Master B | Fail | Pass | Three matched payouts, ledger 6249541 |

The browser decoded identical stereo samples for 15 seconds at 48 kHz. Each [controlled testnet purchase](../release/transactions.md) paid three times 2 XLM. Fees were 99,076 and 99,347 stroops respectively. The [index](../../fixtures/index.json) records the network ID, contract, payer, transfers and hashes. The team controls the payer, recipients and editor. The policy covers a dated testnet interval. No current network availability is inferred.

Run node scripts/fixtures/index.mjs --check after build to compare both captures with the transaction register, verify both editions, match the stripped audio and backup and recheck the six-second cut against A. Run pnpm exec playwright test self-service.spec.ts verifier-errors.spec.ts demo.spec.ts full-orbit-offline.spec.ts report.spec.ts for playback, reversal, actual downloads, PDF contents and trust reset. Missing evidence or policy remains Unknown. Changed terms, a replaced receipt, wrong campaign and changed sample fail separately. The stripped copy needs a backup, and identical audio alone cannot identify which purchase it came from.

## Judging tradeoff

The replay improves working product and innovation by exposing separate payment and campaign outcomes. Download checks and rejection tests improve auditability. Co-hosted sample trust is convenient but risks confusion, so the example labels its provenance and personal review starts empty. The workflow addresses a client delivery error. Adoption and time savings remain unmeasured.

## Local SHA-256 record

These fingerprints identify this build only. A recipient still needs independent confirmation.

~~~text
f0b51136176a9f74937b1c02268998d5a88c1b1a1d821c9bc6bd21722e01bf15  verifier.html
96ab20d1ed713d50a22f88ca58dbc9d224fc2c9e53dbff7cdda7bb5e66e8685a  studio-offline.html
d843080fe8e7dbec1ddbd67ef58c1e9b14cbe9b53f3aaae170bb1bc6f726fd64  stemproof.exe
c0c80eb633a363e12a1ceb0e29cc66990707387acb64c7e9b3b46c4e42857f71  SHA256SUMS
98c16c84276d640a988e8843c5265bc32b9d396bb30d677b73bbb67255942331  EXAMPLE-SHA256SUMS
~~~

## Final validation

Refreshed the clean source export with the uncommitted implementation and reused the baseline build cache. pnpm typecheck, pnpm test and pnpm bench passed. The suite ran 77 Cargo, 207 Vitest and 65 Playwright tests. The separate disposable PostgreSQL integration and configuration checks passed. The final benchmark measured 407 ms cold launch, 234 ms first review, 202–219 ms warm reviews, 418–423 ms comparisons and 335.4 MiB summed renderer peak for the maximum-size case. These are machine timings, separate from human trials. Inspected the local Team fallback, Examples and payment views at 375 and 1280 CSS pixels without page overflow.
