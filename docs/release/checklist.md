# Current release status (`dfefa8d` · 28 December 2026)

On 28 December 2026 [Verify StemProof](https://github.com/zaikaman/StemProof/actions/runs/52303747224) passed 49/49 jobs for [`dfefa8d`](https://github.com/zaikaman/StemProof/commit/dfefa8d7baf85695554263a28249e4ebfe66975a) and [Deploy](https://github.com/zaikaman/StemProof/actions/runs/52305225197) released it to Heroku and Vercel. See [testing.md](testing.md#measured-baseline-dfefa8d--28-december-2026) for exact `dfefa8d` metrics (`212` Rust, `874` Vitest, `93` Chromium, `settlement.rs` `50/50`, all mutation gates 100.00%). On 28 December 2026, read-only `pnpm verify:testnet` passed 17/17 against live Soroban RPC (unified v4 WASM hash), Horizon (all 13 recorded Testnet transactions and payouts), Heroku `/ready`, Vercel `/api/v2/capabilities` and Vercel `/api/v3/capabilities`.

The Phase 12 audit section immediately below records the earlier `d21b65a` baseline from 27 December 2026 (`settlement.rs` `53/61`, 45 sampled UI states, live recovery/3-slot runs). Keep each commit's checks separate.

---

# Phase 12 · Full Orbit audit · 27 December 2026 (`d21b65a`)

**Verified release (`d21b65a`).** On 27 December 2026 all 49 jobs in [Verify](https://github.com/zaikaman/StemProof/actions/runs/52119791953) passed for [d21b65a](https://github.com/zaikaman/StemProof/commit/d21b65a41b83940e58c58c166c858a09bd6cf592) on public main. [Deploy](https://github.com/zaikaman/StemProof/actions/runs/52120765665) released the same revision to Heroku and Vercel. A fresh clone ran the demo before dependency installation. Independent Windows builds matched all eleven SHA-256 entries with opposite Git line-ending settings. The working tree was clean and local main matched origin/main.

**Production checks.** The backend returned HTTP 200 from `/ready`. Both [base](https://stemproof.vercel.app/api/v2/capabilities) and [arrangement](https://stemproof.vercel.app/api/v3/capabilities) profiles reported read, publish, checkout and recovery ready. All eight [developer examples](https://stemproof.vercel.app/#developers) returned their expected reasons. Changing the campaign produced `CAMPAIGN_MISMATCH` while settlement passed. The page fit 320 and 1440 px. The downloaded verifier, offline Studio and Windows CLI matched the hosted build manifest. These checks made no purchases. The live Testnet rehearsals below used isolated local services.

## Rehearse the delivery

1. Run `pnpm demo` with Node 24 and pnpm 10.22.0 before installing dependencies. The packaged replay uses no credentials. `pnpm demo -Check -Port 5307` checked 141 local files, 83 previews and restricted routes. After browser setup, run `pnpm demo -BrowserCheck -Port 5307` to exercise playback, receipts, PDF, tampering, restoration, the USDC example and the downloaded verifier.
2. Compare [Spring A](https://horizon-testnet.stellar.org/transactions/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) and [Winter B](https://horizon-testnet.stellar.org/transactions/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee). Horizon confirmed both historical Testnet transactions and the seven distinct transactions in the [eight-capability table](#eight-capabilities). In disconnected Chromium the two masters had identical audio. Spring passed A and Winter passed B. Each other file reported `CAMPAIGN_MISMATCH` while settlement passed. Both matching JSON summaries exported. Removing the evidence returned Unknown.
3. Open Developers and run the eight [v4 examples](../../sdk/README.md#version-4-test-vectors). The local hybrid grant and historical receipts exercise separate claims. Check the audience, intended edits and the independent client brief before releasing a file. Preserve the signed terms, original trust inputs and proof under the [retention procedure](../operations/collector.md).

## Interrupted order on Stellar Testnet

One operator used disposable accounts and isolated local storage with `testnet-p30-20261227-v4`, checkout `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ`. The stopped collector refused registration before broadcast. The [successful transaction](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) used one submission at ledger 6470076 with a fee of 54,699 stroops. Horizon confirmed the following transfers. Balance readings came from the local rehearsal.

| Musician wallet | Before · test XLM | After · test XLM |
| --- | ---: | ---: |
| `GBA5LLL7XW3XKJ5GTQ4VNC7KZBAF4YCKHGYKKFV2MKIKTA5MFHSVL2BN` | 10,000 | 10,001 |
| `GBQ2QOE6M2AB66AK6AAMPZSZIYUJIRRPBK3ZPDGN4LEDKFBV3HMTMOGZ` | 10,000 | 10,002 |
| `GBU5WLMDUTGXYIZIBXAWNCUAZC5NUPS4OCKUUOW6NHC2WFELW4TPUUQA` | 10,000 | 10,003 |

The harness simulated closing before order registration. Recovery produced one order and one confirmation event in the outbox. All three unauthenticated original requests returned 403 and buyer requests returned 200. The archive supplied a 221,757-byte bundle. The CLI, WASM and offline Chromium verified the resulting WAV. This private delivery preceded final UI and packaging adjustments. An [earlier independent order](https://horizon-testnet.stellar.org/transactions/1fb6bd926d27d9093b2a5946cb5c47ec186c66076ef9328baf7d1ac6d1374a11) settled at ledger 6469963 but its integrated browser run timed out. Keep the two transactions separate.

## Three-slot regression on Stellar Testnet

The separate [three-slot checkout](https://horizon-testnet.stellar.org/transactions/ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3/operations) used `testnet-p30-20261218-v2-1` and contract `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ`. One submission at ledger 6471170 paid 2, 3 and 4 test XLM plus a transaction fee of 7,740,378 stroops. Both this checkout and the v4 recovery paid the 100-stroop base inclusion fee (no surge pricing); the ~141.5x fee spread came from inline Soroban state restoration of the archived contract instance and 13,287-byte WASM (`archived_soroban_entries: [5, 6]`), producing 33,885 non-refundable + 7,706,393 refundable stroops (7,704,527 stroops rent, 99.54%) versus 25,774 non-refundable + 28,825 refundable stroops (26,549 stroops rent) on live v4. Horizon, balance deltas, dashboard rows and the three CSV exports agreed on the payouts. The runner checked denial of unauthenticated original requests and retrieved the purchased audio with signed buyer challenges.

The collector assembled 189,945 bytes of proof. The CLI and offline Chromium produced identical JSON reports on the new WAV. Changing just the campaign ID produced `CAMPAIGN_MISMATCH` and left settlement valid. The browser made no network requests. The delivery and private order stayed in ignored local storage. The CLI keys stayed outside the repository.

## Verification and release boundaries

- **Working product and code quality.** The [quality report](testing.md#phase-12-results) covers the committed revision. Both optimized arrangement contract variants, lint, type checking, 204 Rust tests, 12 contract invariants, 873 Vitest cases, 53 WASM exports, 59 adversarial parity cases and the offline benchmark passed. Hosted TypeScript coverage reached 93.71% of lines, 92.65% of statements, 85.70% of branches and 95.21% of functions. Rust line coverage was 97.80%. The settlement mutation run caught 53 of 61 viable mutations, matching the prior report. The eight survivors remain a test limitation. TypeScript mutation testing detected 1,073 of 1,079 mutations (99.44%). The collector restarted with egress disabled. Service tests used disposable PostgreSQL and object storage. The encoder route also passed separately with the local model available.
- **Rendered checks.** Playwright passed 93 Chromium cases with zero skipped or flaky results. The separate review exercised 27 scenarios, capturing 45 states at 320, 390, 768 and 1440 px in both themes. Screenshots stayed under the ignored `.local/ui-review/p12/` directory. Keyboard checks covered key inspection, focus return, wrong-wallet backup rejection and reload after an empty catalog. The lowest sampled text contrast was 4.78 to 1. Accessible names and status roles were checked programmatically. No physical screen reader was used.
- **Delivery packages.** Local Vercel staging succeeded. The Heroku package used the pinned Linux exnode and encoder digests. All nine bundled Node checks passed locally.
- **Innovation and market fit.** Compare the matching summary with the wrong campaign, inspect the treasury routing ID and try the missing and incorrect view keys. A passing payment cannot answer which WAV the client can use. A standing grant is limited to signed terms. See [trust limits](../../README.md#trust-assumptions) and the earlier table for experimental features.
- **Resource and upgrade risk.** At 16 grants the registry and inline test-host estimates were 62,620 and 83,612 bytes. The dry run preserved three orders, three PQ keys and three verification keys, rejected replay and checked rollback and both dated reports. No live upgrade ran.
- **Credits and privacy.** The [notices](../../THIRD_PARTY_NOTICES.md) and [archive](../../demo/notices.zip) cover emitted browser packages and WASM dependencies. Ten npm records outside the emitted browser lists lacked local texts. Cargo and pnpm audits passed with an empty exception list. Secret scanning included new files. Preserve upstream Soroban SDK source verbatim. Its comments contain pictographs and are excluded from the first-party emoji check.
- **Submission audit.** Reviewed the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [official rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) in Chrome. The countdown showed 29 December 2026 at 20:00 UTC as the deadline. Review the public source on main at the deadline, the README setup and disclosures, the labeled Testnet records and the dependency credits. Only work within the submission window counts. For later releases, confirm a clean checkout with `git status --short --branch` and compare the Verify and Deploy commit IDs. Entrant eligibility and submitting the BUIDL remain with the operator.

---

# Phase 11 · Testnet evidence reviewed 27 December 2026

**Local source.** [Public main at 1708049](https://github.com/zaikaman/StemProof/tree/17080491719ec9e713f1f1b25b6cf000f2f7e3f9) plus uncommitted Phase 11 changes. The linked commit alone excludes these changes. No release, hosted build of these edits, independent audit or live upgrade is claimed.

## Reproduce the decision

1. Run [`pnpm demo`](../../README.md#how-to-run) for the packaged historical replay. For the rebuilt verifier, follow the [offline rehearsal](../demo/rehearsal.md). The two December 18 purchases have identical PCM and different campaign rights. Switch the independent brief to change which file passes. Retain both payment results and export the matching client summary.
2. Check the [interrupted purchase](../acceptance/gate-a-recovery.md) on `testnet-p30-20261227-v4`, contract `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ`, WASM SHA-256 `88c94ea22e54eed12efaff605e7ac0c49fd7d917258c8700ceb61dac66e60449`. Transaction `02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447` at ledger 6469604 paid 1, 2 and 3 test XLM. The separate [Studio delivery](../demo/rehearsal.md) used `d31231a7a0e43bb7a67390d7ffda2bf714fda3d53f153189b56e0331b0e38181` at ledger 6469674. Neither new delivery is a public fixture.
3. Compare each operation below with its own contract and [deployment registry](../../packages/stellar/src/deployment.ts). Horizon returned successful operations for the listed historical transactions. Dates are ledger dates in UTC, which can differ from local rehearsal dates. Testnet history can expire. An operation record alone cannot establish offline verification, current readiness or key custody.

## Eight capabilities

All transaction links identify **earlier Stellar Testnet runs**. The last column describes local checks and evidence boundaries on December 27. The two USDC rows share one purchase.

| Capability | Earlier contract | December 2026 · ledger · transaction | Local check and limit |
| --- | --- | --- | --- |
| [Hybrid signatures](../acceptance/cap87-pq.md) | `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` | 25 · [6441039 · d00a65a4](https://horizon-testnet.stellar.org/transactions/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6/operations) | Registered and inline keys in one checkout. Local tests bind the key and grant and verify hybrid editions separately. |
| [USDC](../acceptance/usdc-cap84.md) | `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` | 26 · [6447218 · 9e96296c](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | Three payments of 10,000 units each on `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Fee of 146,192 test XLM stroops. This used the raw-digest pilot before the SEP-53 deployment. |
| [Multiplexed treasury](../acceptance/usdc-cap84.md) | Same treasury and checkout as the USDC row | 26 · [6447218 · 9e96296c](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | Full routing IDs 70001, 70002 and 70003. Local verification rejects an altered ID. |
| [Checkout-only delegate](../acceptance/cap71-smart-account.md) | `CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD` | 27 · [6473284 · 7700eb4c](https://horizon-testnet.stellar.org/transactions/7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03/operations) | 1 test XLM on unified v4. Direct transfer, wrong RP and wrong origin refused in simulation. |
| [Historical passkeys](../acceptance/cap71-smart-account.md) | `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V` | 26 · [6448917 · c8051778](https://horizon-testnet.stellar.org/transactions/c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c/operations) | Delegated spend of 10 out of 15 test XLM. Local contract tests reject revoked, expired and over-budget authority. |
| [Supervisor](../acceptance/x402-agent-pay.md) | Same checkout as the passkey row, different account and order | 26 · [6452995 · 7710705d](https://horizon-testnet.stellar.org/transactions/7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358/operations) | Three payments of 2 test XLM. Local tests check receipt acceptance, quarantine and human approval boundaries. |
| [Confidential payment](../acceptance/zk-confidential.md) | `CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK` | 26 · [6457438 · 34e6cfb0](https://horizon-testnet.stellar.org/transactions/34e6cfb037801096010da35a8f5dbd5b0e0bfa14f0e6c57fb875dd418fdb6369/operations) | This payment's opening stays private. The separate demo receipt covers matching, missing and incorrect keys. Wallets remain public. The integration is experimental. |
| [ZK compliance](../acceptance/zk-compliance.md) | `CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK` | 26 · [6458143 · 0be318a8](https://horizon-testnet.stellar.org/transactions/0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674/operations) | The redacted export matches the prior commitment and rejects a different brief. Groth16 used a single-operator setup without an independent ceremony. |
| [Governed upgrades](../operations/fleet-upgrades.md) | `CDBPXTZ4PSMPJ5RTN4B4EDABXF4DTS2DHPX5WPZ3IVQARLSBUAIS77LH` | 27 · [6464265 · fb220798](https://horizon-testnet.stellar.org/transactions/fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b/operations) | Isolated historical fleet. Local dry run checked three orders, three PQ keys, three verification keys, replay and archived reports. Rollback ran only on the disposable host. |

## Local release checks

- Verify identity and readiness before signing. The workspace restricts historical catalog routes to recovery. The two confidential pilots use their own evidence format. The seeded unified workspace advertises all eight features. A stopped collector refuses registration. Unknown epochs, stale sessions, unsupported assets and foreign order backups are covered by negative tests.
- Compare the CLI, WASM and packed SDK under the original policy and validator pins. The 59 adversarial reports agreed. Replay the older quote-format delivery with its original verifier as described in the [fleet instructions](../operations/fleet-upgrades.md).
- The Windows build, type checks, lint, Rust checks, 867 Vitest cases, 53 WASM exports, disposable workspace tests and isolated collector restart passed. After timeouts during concurrent runs, the isolated Chromium run passed 93 cases with zero skips or flaky results. A clean export of the packaged demo verified 139 files and 83 previews.
- The security scans reported no findings. The license check found texts for every emitted browser package and WASM dependency. Ten npm records outside the browser bundles lacked local texts.
- The [verification](https://github.com/zaikaman/StemProof/actions/runs/52098250382) and [deployment](https://github.com/zaikaman/StemProof/actions/runs/52099158951) on GitHub passed for the base commit only. The live purchases preceded final recovery routing and import validation adjustments. Those changes were checked locally without repeating the payments.
- Keep [Phase 12](../../specs/stellar-2026-dual-network/tasks.md#phase-12-polish-cross-cutting-hardening--release-gates) separate. A local rehearsal does not establish a hosted deployment, final submission or independent review.

---

# Local candidate • 15 December 2026

> Historical release snapshot for the 15 December candidate. Its blocked status and artifact hashes do not describe the current main branch. See the [current README](../../README.md) and [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for the product and reproducible checks.

**Release blocked.** Testnet 0.1.0 from main at ddc4c1d874074926a53cae6ba79c134fd678c34a with uncommitted Phase 7 changes. Built at 07:17:00 UTC. The base commit alone cannot reproduce the changes. Use the source manifest digest below to identify the build inputs. No frozen revision, public URL or submission exists.

## Local validation

- T268 restored and completed for the six local archives. Each contains the same 389 files under licenses, including the [distribution notes](../../THIRD_PARTY_NOTICES.md), font notices, Rust library notices, package inventory and source references. The site, verifier and offline editor have 55, 32 and 26 package entries respectively, including overlap. Every entry has a checked text. The only unresolved record in the wider 684-record inventory is HOT Wallet SDK 1.0.11, absent from all three emitted package lists.
- The T268 rebuild passed typechecking and archive checks. All 65 product hashes match the preceding tested candidate. The suite totals below refer to that earlier run. The packaging checks rejected a modified notice and a scratch inventory that included the unresolved SDK.

- [Clean source export](../acceptance/clean-build.md) and workspace passed all [322 cases](../acceptance/deterministic.tsv). The complete 65-asset deployment inventory matched across both roots. [GitHub workflow](../../.github/workflows/verify.yml) configured. Remote execution unverified.
- [Adversarial matrix](../acceptance/adversarial.md) regenerated identically. Both testnet purchases and the pre-signed recut verified. The 27 indexed files totaled 50,296,050 bytes. Contract hash and bindings matched. Startup and restart passed for the isolated Linux collector. [Hosted staging](../acceptance/staging.md) pending.
- [Demo and local handoff](../../specs/verify-music-licenses/quickstart.md#guided-demo) checked on loopback and from disk. Extracted all six ZIPs in separate directories and rehashed entries against their inner manifests. Tested the extracted CLI against both briefs in both directions, recut, stripped WAV with backup, damaged sample, borrowed receipt, missing file and missing trust. All ten exit codes matched.
- [Constitution](../../.specify/memory/constitution.md) review covered bounded decoding, separate findings, deterministic verification, independently supplied trust, explicit consent and fail-closed delivery. Shared Rust checks are reused in both runtimes. No contract or wire format change. No credential, spending or live acceptance step belongs to CI. Full acceptance remains open under the [requirements matrix](criteria.md).

## Remaining gates

1. Review [wallet advisories](../build/dependencies.md) against the bundled code.
2. Review [memory results](../acceptance/performance.md). Warm review and edit targets passed. Comparison and maximum-container renderer peaks exceeded 256 MiB.
3. Confirm independent roles and keys, reserve an order and obtain operator and hosting authorization. Check deployed headers, extension, [live purchase and recovery](../acceptance/live-pilot.md). Retain [testnet only](network.md). No mainnet quote, simulation or approval.
4. Freeze authorized inputs and source, rebuild and rerun deterministic and live checks, then verify the [hosted kit independently](../acceptance/distribution.md). Check both briefs against both WAVs and compare the four reports with the verifier decisions. Record fixes and retests. Rerun the quickstart against the final bytes. Recheck hashes and repeat affected distribution checks after changes.
5. Complete the [timed rehearsal](../demo/rehearsal.md), capture and approve the [video](../demo/video.md). Check [eligibility and publication gates](submission.md) before requesting separate publication and submission approvals.

## Local inventory

Candidate directory `dist/release-59112489-a875-4292-9711-2b517b93706e`. SHA256SUMS digest `4e4e381c9eaaa89fbc6e515e3909c3afcaa578279658c7d8d3803e73c0d54070`. This local inventory has no independent publisher attestation. Keep reviewer inputs separate. ZIPs include timestamped build metadata. Generate a fresh manifest for each build.

~~~text
874648a0949a6c66becf5dffa3273259ef3857bd81850c7c3c56c95ac422e818  build.json
917620c240f63dc7c527ac05f1c898b764f4ece6256720ec44978693e76b86da  deployment.json
46222486c6d4b92a28b431c2a862e8603fe11c51f83034011df21a4ba67bc924  source.sha256
7ab71a331eb417b45c25bacbc2a47a86cb6faa93f5743d6fc19d35a4a80ae16a  stemproof-0.1.0-ddc4c1d8-cli.zip
ac6838b6d777ddbeae5eadd0397f6e69e09e9c2d90027c1f2389109d8ec8b67f  stemproof-0.1.0-ddc4c1d8-contract.zip
484f04ec6c573ae71fe87fae01a92fe568f5b7cb1390ba6583dd08436d15d964  stemproof-0.1.0-ddc4c1d8-examples.zip
5eb87af2b609066ab58486776f55a19cd7a9737bad14bd1b819c344a5a43a4f1  stemproof-0.1.0-ddc4c1d8-inputs.zip
6100a1d3d0ab0f7fd08b7968faf288a17513165244e4e1af1ad911bc27c564f6  stemproof-0.1.0-ddc4c1d8-offline.zip
e734da8ed44034f2ad1ff0180b5fe2ed1bda7aa0ee0802ad7bc0ba09cf3813db  stemproof-0.1.0-ddc4c1d8-studio.zip
~~~
