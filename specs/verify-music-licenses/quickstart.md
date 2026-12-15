# Quickstart and acceptance rehearsal

[Plan](plan.md) · [Review interface](contracts/review.md) · [Collection](contracts/receipts.md)

Run commands from the repository root in PowerShell on `main`. The deterministic suites cover licensing, collector restart and historical evidence. A fresh payment requires the separate [operator procedure](../../docs/acceptance/us2.md).

## Check the workspace

```powershell
git branch --show-current
$env:SPECIFY_FEATURE_DIRECTORY = 'specs/verify-music-licenses'
& .\.specify\scripts\powershell\check-prerequisites.ps1 -Json
git diff --check
```

Expect `research.md`, `data-model.md`, `contracts/` and `quickstart.md`. Setting the feature directory makes this work on main even if the local ignored `.specify/feature.json` is absent.

## Phase 1 setup

Use PowerShell 7 and the [Windows toolchain instructions](../../docs/build/toolchain.md), including the patched Go selection in the [dependency review](../../docs/build/dependencies.md). The [clean export run](../../docs/acceptance/clean-build.md) used Windows x64, Rust 1.93.0, Node 24.11.1, pnpm 10.22.0, Stellar 30.0.1, wasm-bindgen 0.2.130 and Chromium 160.0.8195.19. The full operator tool check also requires Go 1.26.12 and the pinned exnode. Populate these caches online first.

~~~powershell
./scripts/check-tools.ps1
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm typecheck
pnpm test
~~~

Run `pnpm demo` for the guided comparison and a link to the example downloads. For source development use `pnpm bindings`, then `pnpm dev`. Open the Vite URL, choose **Open app** and use the sidebar to move between the studio and verifier. The [collector guide](../../apps/receipt-service/README.md) covers Docker and Windows configuration.

The root test command runs Cargo offline, setup guards, Vitest, builds and Playwright. Select test:cargo, test:signing, test:replay, test:service or test:browser for individual checks. Exit 2 identifies prerequisites or blocked configuration and exit 1 identifies check failures. Run in an environment free of wallet, RPC, bypass and project secrets. Source checks catch common native network APIs. For hard isolation disconnect the machine after setup.

Place ephemeral tests in tests/signing and tests/recovery, immutable vectors in tests/replay or tests/parity and in-process fixtures in tests/service. Vitest discovers *.test.ts and *.test.tsx. Cargo discovers integration tests in each member’s tests directory. Import test and expect from ./offline in tests/e2e/*.spec.ts. Playwright uses temporary contexts and file URLs with local module loading enabled for trusted build outputs. Keep operator-only tests under tests/live. The separate test:testnet command refuses to run without an explicitly approved testnet configuration.

## Phase 2 local rehearsal

Use the [historical controlled testnet pair](../../docs/build/hour-36.md) and [portable kit instructions](../../docs/build/hour-48.md). The following commands use cached dependencies and saved evidence. They require no key or live transaction.

~~~powershell
cargo build --offline --locked -p stemproof-cli
./scripts/rehearse-phase2.ps1 -Verifier ./target/debug/stemproof.exe -Trust fixtures/trust
./scripts/pack-phase2.ps1
~~~

Expect twelve matching outcomes. The kit and separate trust archive are in dist/phase2. Authenticate them separately for the independent run. Never rerun the live purchase scripts to review these files.

## Phase 3 offline verifier

Build with the locked toolchain from Phase 1. Run these commands from the repository root after fetching the locked Cargo and pnpm packages and installing Chromium. The bindings script requires the Windows wasm-bindgen CLI 0.2.130 and wasm32-unknown-unknown Rust target.

~~~powershell
pnpm build
Get-Content dist/SHA256SUMS
$trust = @('--policy','fixtures/trust/policy.json','--validators','fixtures/trust/validators.toml')
& ./dist/stemproof.exe brief check --brief fixtures/briefs/a.json
& ./dist/stemproof.exe policy check @trust
& ./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
~~~

Open a standalone copy of `dist/verifier.html` in a fresh Chromium profile. The landing page works directly from disk. Choose **Open verifier** or append `#verify` to the file URL to go straight to review. The interactive mix, recut, WAV editions and campaign switch on the landing page are illustrations only. Choose the brief, policy and validator set from independent sources. For the local rehearsal use the same testnet files as the commands above. Choose Open WAV for A and Compare WAV for B. Switch the brief to B. The passing master switches with it. Use Listen to select individual source recordings and License & splits to inspect transfers. Expand any finding to see the reason. Save PDF includes private agreement text. Save JSON omits that text. The individual originals preserve the UTF-8 bytes.

For a new brief, supply the client's 64-character lowercase hex campaign and recipient IDs, the intended use and the exact UTC second. For a new trust snapshot use a separately confirmed deployment and role roster. Use a fresh output path for each file. The commands below assume the client values and the two reviewed input files are already available.

~~~powershell
& ./dist/stemproof.exe brief create --campaign $campaign --recipient $recipient --label $label --use-code 1 --use-at $utcSeconds --out client.json
& ./dist/stemproof.exe policy enroll --deployment deployment.json --roster roster.json --validators validators.toml --out enrolled.json
~~~

The deployment input uses the [policy fields](contracts/review.md) with schema `stemproof/deployment/1`, omitting signers and validatorFileSha256. The roster contains only schema `stemproof/roster/1` and signers. Enrollment computes the validator hash and validates the snapshot locally. The reviewer must confirm the deployment code and participant identities independently. Never enroll data from the offered WAV. See the [independent review record](../../docs/acceptance/us1.md) for pending checks.

## Phase 4 licensing studio

After setup, run `pnpm demo`. Follow the historical testnet downloads link in the terminal to open **Examples**. Choose **Try a new testnet purchase** and **Open testnet workspace** only for a separate approved session. For an offline rehearsal run `pnpm test:browser`. This includes isolated wallet and transport tests, genuine receipt replay and collector restart using local historical data.

1. Use **Contributor** to create each musician or editor key privately. Save and reopen the encrypted file before signing. Compare public fingerprints and payout addresses independently. Keep the passphrase separate. Signing sessions lock after five minutes without signing.
2. In **Workspace**, select **Reviewed policy** and **Validator snapshot**, then **Check trust files**. For a new policy, an independent reviewer must first confirm the deployment, roles, full key fingerprints and payouts over a separate channel. Use **Enroll a new testnet policy** and confirm each signer separately. The historical policy only covers its recorded interval. For new orders obtain a current independent roster and ledger interval. Select **New project**, enter campaign details and select three distinct mono PCM16 48 kHz WAV files. Agree on a fixed original if any musician denies recuts.
3. Exchange requests and quotes privately. Each musician selects their own recording and terms. Freeze the order, then return the separate offers to each musician for final consent. A changed quote requires renewed approvals.
4. Before any authorized payment, start the [collector](../../apps/receipt-service/README.md) and follow the [testnet acceptance guide](../../docs/acceptance/us2.md). Review payouts and the separate simulated fee. Registration must succeed before a single send. If interrupted, reopen **Orders** and check the original transaction. Never create a replacement to resolve a missing response.
5. Save the private journal and verified receipt separately. After a browser reset, import the journal and reattach recordings by digest. Use **Recover evidence from a file** to verify an existing receipt or reconstruct it from the saved metadata and an archive transaction bundle. Reopen under the independent policy to check the proof again.

The portable reconstruction command below runs locally after `pnpm bindings`. Supply the original hash and a single transaction claim with the full transaction set. Choose a new destination file.

~~~powershell
node scripts/recover-receipt.ts journal.json $txHash archive.json policy.json validators.toml proof.json
~~~

## Phase 5 arrangement and delivery

Run `pnpm demo`, choose **Workspace** and check the independently reviewed trust files. See [the delivery evidence and replay commands](../../docs/acceptance/us3.md) for a local exercise without a wallet or editor key.

1. In **New project**, import three distinct mono WAVs. Use **Play mix**, the shared seek rail and the individual frame controls. Drag either edge to trim or the body to move an entrance. Trim first or lengthen the master if the recording fills its entire duration. Enter 65536 for unity gain. Use **Save arrangement** to resume later under **New project**. Draft previews cannot deliver files.
2. If the purchase must be fixed, lock the original before preparing requests. Review all three tracks. Changing a fixed original requires a new project and consents. Unlocked drafts may be edited after purchase within the signed permissions.
3. In **Orders**, open the verified receipt and choose **Continue to studio**. Reattach missing recordings by digest. Verify the order, frame positions, contribution labels and clipping count. Muted or silent tracks can have verified payments.
4. Choose **Client brief JSON**. Inspect the intended campaign, recipient, use time, editor, purchase and master hash. For an approved new edition choose **Review and sign**, select the encrypted editor key and enter the passphrase locally. To replay the current arrangement without signing, choose an existing **Signed private WAV** or open its record in **Saved editions**.
5. Check the enabled downloads. The listening WAV contains stereo audio only. The private WAV and backup contain recoverable recordings and agreements. Send those privately only to the approved recipient. Use the independent verifier to check the private file, or pair the listening WAV with its matching backup. Save the files yourself and confirm their presence before closing the browser.

## Phase 6 offline studio

Run `pnpm build` and authenticate the files against `dist/SHA256SUMS` from a trusted copy. Disconnect and open `dist/studio-offline.html` directly in Chromium. No server, saved Studio project or wallet is required.

1. Choose **Production WAV** and the independent **Client brief**, **Trust policy** and **Validators**. A stripped WAV also needs its matching **Evidence backup**. For the cleared example use `fixtures/masters/a.wav`, `fixtures/briefs/a.json`, `fixtures/trust/policy.json` and `fixtures/trust/validators.toml`.
2. Choose **Verify original**. Check the purchase date and edition. Use the slider or enter **Start frame** to select six seconds. Play the original and the recut. Review changed source ranges, entrances, gains and muted parts. **Change files** clears the current session.
3. For an independently authorized new edition, compare the editor fingerprint and proposed edition digest. Choose the encrypted editor key and enter its passphrase locally. Select **Sign recut** once. Save the private WAV and backup only for the authorized recipient. The listening file contains only audio. Keep the original.
4. To check the demo without a key, open `dist/verifier.html` and verify `fixtures/masters/recut.wav` and A separately. See [the US4 evidence](../../docs/acceptance/us4.md) for the portable kit and results.
5. To approve a local request or offer instead, choose **Contributor**. Create and reopen an encrypted musician key or unlock an existing key. Select the request or offer JSON and the matching mono WAV, review the terms and sign the quote or final consent. Return the downloaded response privately.

## Phase 7 demo and local release

After setup, use the first command for an unattended preview check. The second opens the guided comparison on loopback. Choose **Check both licenses**, **Try another campaign** and **Campaign B** to see the matching master change. Stop the preview with Ctrl+C before rebuilding.

~~~powershell
pnpm demo -Check -Port 5307
pnpm demo
~~~

For separate offline review, follow the historical testnet downloads link in the terminal. Select **Load recordings** to check the manifest and hear each part. Save both masters and pick a brief separately. These December 15 testnet examples use controlled recipients. Opening Examples never approves a payment. Use the [offline handoff](#rehearse-the-offline-handoff) for verification.

`pnpm build` stages the connected site in `dist/product/studio`, two HTML files and the Windows CLI in `dist/product/offline`, and the contract, WASM and service image inputs in sibling directories. The top-level dist copies support the earlier commands. Run `pnpm release` on main to rebuild, scan, generate the license inventory and check six local ZIPs in a fresh dist/release directory. Validate SHA256SUMS against the publisher's independent record. Keep the inputs archive separate. See the [release checklist](../../docs/release/checklist.md) for open gates and candidate hashes. No release is frozen or published.

## Choose the test path

Follow the [three test suites](plan.md#test-boundaries). A clean checkout can exercise ephemeral local signatures, verify both real purchases and inspect the pre-signed recut. It cannot issue a new edition against a published purchase without the matching authorized editor key. Never commit that key. Replaying a genuine receipt against a new order must fail.

Fresh purchase signing, live submission and export of a newly signed recut require an operator-approved run with separate keys. Use the local collector before submitting through the studio. For a new session, independently confirm each key, role and payout, enroll a dated policy that covers the purchase, then sign quotes and final consents. If any musician denies recuts, agree the initial recipe first. Check that renaming a changed recipe as an original still fails.

## Operator-only checkout

The [early proof exercise](../../docs/build/hour-48.md) and [interrupted purchase](../../docs/acceptance/us2.md#t193-evidence) document prior runs. For a newly authorized hosted testnet payment follow [staging](../../docs/acceptance/staging.md) and the [live pilot](../../docs/acceptance/live-pilot.md). Never run live capture to rebuild the historical examples. While evidence is pending keep the original transaction and use an explicitly dated earlier purchase for review.

## Rehearse the offline handoff

Copy `dist/verifier.html`, `dist/studio-offline.html`, the native verifier and the fixture directory. Obtain the policy, validator file, checksums and brief independently. Use a fresh browser profile, disconnect the machine before opening any file and verify checksums against the separate distribution record.

```powershell
$policy = @('--policy','fixtures/trust/policy.json','--validators','fixtures/trust/validators.toml')
$brief = @('--brief','fixtures/briefs/a.json')
& .\dist\stemproof.exe verify fixtures/masters/a.wav @policy @brief --json
& .\dist\stemproof.exe verify fixtures/masters/b.wav @policy @brief --json
& .\dist\stemproof.exe verify fixtures/masters/stripped.wav --backup fixtures/masters/a.stpf @policy @brief --json
```

Expect exit codes 0, 1 and 0 in order. The second review fails scope only. Check `$LASTEXITCODE` immediately after each command. Omitting both policy and validators for A returns 2 for incomplete evidence. An unreadable input path returns 3. Open the HTML from disk and repeat. Switch to brief B and check that the campaign decisions reverse. Export a failed report and compare each finding and original agreement with the CLI inputs. Drop the policy and confirm the result is incomplete. Play the master in VLC and Windows Media Player.

For the clean offline run, open the supplied pre-signed `fixtures/masters/recut.wav` and compare its purchase with A. For the separate operator-run test, use a fresh purchase allowing edits and recuts. In the offline studio unlock that purchase’s authorized editor key, trim to six seconds and sign a new edition. Verify both files under the same purchase. Repeat with a wrong editor, a restricted grant and a recipient lacking handoff permission. Check that the permitted clean copy contains only format and PCM chunks. Never distribute an editor key in the sample kit.

## Automated verification

~~~powershell
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets -- -D warnings
pnpm typecheck
pnpm test
./scripts/check-dist.ps1
./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust
pnpm bench
~~~

Run deterministic checks after setup with no live credentials. The full test command builds the locked checkout and clients before cold browser runs. Use `./scripts/smoke-collector.ps1 -Context dist/product/service` with Linux Docker and network access for image setup. The service smoke test runs isolated.

A separate opt-in `pnpm test:testnet` requires RPC, the configured testnet checkout and explicit test-wallet approval. Refuse a public-network profile in that command. Compare actual balances, fee, order marker and ledger events. Store signed journals privately. Test import into a fresh studio, reconcile before any attempt, reattach the sources by digest and verify that no imported envelope is sent. Archive timing, two-player checks, independent device review and user timing require recorded manual evidence.

## Review session

Give three producers or editors matched review tasks with ordinary folders and StemProof. Alternate which format comes first and rotate equivalent campaign briefs. Measure from opening the materials to selecting the correct file and preparing the report. Record mistakes, incomplete attempts and adoption feedback separately. Compute `100 × (folder median − StemProof median) / folder median` for completed paired runs, report sample counts and withhold a success claim if any required trial is missing. Use the [release criteria](plan.md#release-evidence) to judge the result.
