# StemProof

**Two identical mixes. Two valid payments. Which WAV can you send to the client?**

StemProof is a music licensing marketplace and multitrack studio for producers, musicians and editors. A producer licenses the individual recordings in a mix and pays the musicians in one Stellar transaction. The editor gets a WAV that can be checked against the client’s brief offline. StemProof verifies the audio, signatures, payment and campaign rights separately, so the editor can explain *why* a file failed and send the right evidence with the right cut.

[**Play the two masters**](https://stemproof.vercel.app/#listen) · [Watch the demo video](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Run locally](#how-to-run) · [Open Studio](https://stemproof.vercel.app/#studio) · [Verify a WAV](https://stemproof.vercel.app/#verify) · [Try the proof examples](https://stemproof.vercel.app/#developers)

[![Two vinyl masters and a shared 15-second waveform in StemProof. Play either master, inspect the receipt or check both licenses.](docs/demo/northstar-listen.png)](https://stemproof.vercel.app/#listen)

**[Stellar Hacks · Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) · Stellar Testnet · [49/49 CI jobs passed](https://github.com/zaikaman/StemProof/actions/runs/52203153761) · [Deployed build](https://github.com/zaikaman/StemProof/actions/runs/52204405045) · [No-wallet demo](#how-to-run)**

[Product evidence](#what-you-can-verify) · [2026 features](#stellar-2026-features) · [ZK proof walkthrough](#private-campaign-compliance) · [Testnet contracts](#stellar-testnet-evidence) · [Test results](#engineering-evidence) · [Trust model](#trust-assumptions)

## See the difference

Northstar’s editor has two 15-second masters in the delivery folder. The client approved the Spring ad and now wants the same music for Winter. Both files sound right. Both receipts show that all three musicians were paid.

1. **Listen.** Switch between Master A and Master B mid-song. The samples are identical. Open **View receipt** to see the three payouts.
2. **Compare.** Choose **Check both licenses**. With Northstar Spring selected, only Master A passes.
3. **Change one input.** Choose **Try another campaign** → **Northstar Winter**. Now only Master B passes. Save the matching PDF or JSON report.
4. **Test the audio independently.** Choose **Change one sample in Master B**. It fails the audio check despite matching the brief. Restore the master and verify it passes again.

| Input supplied by the client | Master A | Master B | Stellar settlement |
| --- | --- | --- | --- |
| [Spring brief](fixtures/briefs/a.json) | Pass | Fail · `CAMPAIGN_MISMATCH` | Both pass |
| [Winter brief](fixtures/briefs/b.json) | Fail · `CAMPAIGN_MISMATCH` | Pass | Both pass |

**What changes?** The recipient, use and use time are the same. The briefs differ in their campaign IDs and display labels. Only the ID determines the campaign match. The WAVs share an audio digest and carry different signed editions, purchase evidence and terms. Renaming the file or changing a display label cannot fix a campaign mismatch.

**Why the brief matters.** A payment explorer can establish who was paid. A sample comparison can establish that two mixes sound identical. Neither tells the editor which campaign the musician’s terms cover. StemProof joins the musician’s signed grant, the purchase’s terms commitment, certified Soroban execution and the producer’s signed mix recipe. The offline verifier reconstructs the audio and checks the result against the independently chosen brief. The audio and agreement text stay off the ledger.

### One checkout, three payouts, one offline decision

The guided example replays two **Stellar Testnet** purchases from December 18, 2026 (UTC+7). The receipts show December 17 in UTC, at 18:17:24 for Spring and 18:18:54 for Winter. Project-controlled wallets paid for [original synthetic recordings](fixtures/audio/README.md). Test XLM has no cash value. Playing the demo sends no transaction.

| Purchase and Testnet ledger | Drums | Bass | Keys | Total before fees | Evidence |
| --- | ---: | ---: | ---: | ---: | --- |
| [Spring · 6301558](https://horizon-testnet.stellar.org/transactions/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761/operations) | 2 | 3 | 4 | 9 test XLM | [Order A](fixtures/receipts/a/order.json) · [Proof A](fixtures/receipts/a/proof.json) |
| [Winter · 6301576](https://horizon-testnet.stellar.org/transactions/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee/operations) | 2 | 3 | 4 | 9 test XLM | [Order B](fixtures/receipts/b/order.json) · [Proof B](fixtures/receipts/b/proof.json) |

The [three-slot checkout](contracts/checkout/src/settle.rs) settles all transfers together. A failed transfer rolls back the other transfers and order marker. Even with identical payees and amounts, putting Winter’s proof on Spring’s order yields `WRONG_ORDER`. [Follow the code and exact payout accounts](#follow-one-checkout-to-three-musicians).

## What you can verify

**When the client needs a six-second cut.** In the [Golden Chords rehearsal](#request-permission-for-a-campaign), the public 3.5 test XLM license excluded recuts. The buyer offered 6 for permission to make a shorter ad. The musician countered at 7. The [accepted order](https://horizon-testnet.stellar.org/transactions/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37/operations) paid 2 for drums, 2 for bass and 7 for keys. A producer can keep that agreement with the edit, share a listening copy for approval and supply the private evidence to the reviewer. The client can check the exact cut again after the workspace goes offline.

| Question | Reproducible check | Observed result |
| --- | --- | --- |
| Can the buyer finish after an interruption? | [Unified v4 order · ledger 6470076](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) · [Recovery steps](#checkout-and-recovery) | One transaction paid 1, 2 and 3 test XLM. Restart recovered one order, three protected originals and a WAV that passed in the CLI, WASM and disconnected Chromium. |
| Can an editor catch a genuine receipt attached to the wrong delivery? | [Swap only the brief or proof](#verify-a-delivery-from-powershell) | Wrong campaign fails scope. A swapped proof fails settlement. A changed sample fails audio. Missing evidence yields Unknown. |
| Can a producer deliver a shorter ad? | [Golden Chords workflow](#find-compatible-parts) · [Six-second recut](#check-a-multitrack-purchase-and-an-exact-cut) | A restricted grant requires permission or substitution. An authorized recut has a distinct signed edition and can reuse the original purchase. |
| Can a producer find a similar sound without uploading the reference? | [CLAP audio matching and Supervisor](#what-changes-for-a-producer) | The browser compares 512-value embeddings locally. Rights checks still govern edits and checkout. |
| Can a musician add a post-quantum signature? | [Hybrid grant](#eight-checks-you-can-run-without-a-wallet) · [Testnet purchase](#what-ran-on-stellar) | Ed25519 and ML-DSA-44 signatures bind the grant to the wallet. The buyer’s edition has a separate signature check. |
| Can the client check sensitive terms? | [Replay the same redacted receipt with two commitments](#private-campaign-compliance) | The Groth16 proof passes with the original brief commitment and fails with a different one. This experiment covers one encrypted payment. |
| Do the different verifiers agree? | [Tests and reproducibility](#tests-and-reproducibility) · [Hosted run](https://github.com/zaikaman/StemProof/actions/runs/52203153761) | CLI, WASM and SDK reports matched in 59/59 adversarial cases. All 12 settlement invariants passed. |

**Release scope.** [Source 21303ac](https://github.com/zaikaman/StemProof/commit/21303acb5b80cef9a5bc088489ffb4f23db8b3f3) passed [49 verification jobs](https://github.com/zaikaman/StemProof/actions/runs/52203153761) and [deployed to production](https://github.com/zaikaman/StemProof/actions/runs/52204405045) on December 28, 2026. **Stellar Testnet only.** The packaged demo replays archived purchases. The December 27 recovery and three-slot purchases used isolated services and project wallets. No real customer files or adoption figures are presented.

[2026 features](#stellar-2026-features) · [Stellar transactions and contracts](#stellar-testnet-evidence) · [Offline checks](#offline-rehearsal) · [Build from source](#build-from-a-clean-clone) · [SDK and webhooks](#developer-platform) · [Production workflow](#work-with-a-new-campaign) · [Client handoff](#deliver-a-specific-commercial-edition) · [Architecture](#architecture) · [Trust assumptions](#trust-assumptions) · [Tests](#tests-and-reproducibility)

### Who uses StemProof

| At this point in a job | The decision | What StemProof gives you |
| --- | --- | --- |
| A musician lists a keyboard part | Can a buyer turn it into a shorter ad? | A signed grant with edit permissions, a price and a payout wallet. A private counteroffer can cover one buyer’s campaign. |
| A producer scores a spot | Can I repeat the bass line and duck it under dialogue within budget? | A playable arrangement, checks against the grants and an itemized checkout before signing. |
| A client reviews the cut | Which version did I approve? | Timestamped comments, version-specific decisions and a downloadable decision receipt. |
| An editor delivers the files | Which WAV belongs in the Winter campaign folder? | An offline verdict per file and a combined report to keep with the delivery. |
| A developer integrates an asset library | Should this file enter the delivery queue? | An [offline SDK](#developer-platform), structured findings and signed notifications for connected workflows. |

## How to run

### Run locally without internet

Use Node.js 24, pnpm 10.22.0 and desktop Chromium. The packaged demo needs **no dependency install, environment variables, wallet, account or database**. Clone while online, then disconnect.

```sh
git clone --depth 1 https://github.com/zaikaman/StemProof.git
cd StemProof
pnpm demo
```

Open [the comparison](http://127.0.0.1:5173/#listen) or use the URL printed by the launcher. Without pnpm, `node demo.mjs` starts the same demo. Stop it with Ctrl+C. Marketplace includes 83 audition previews. **Add to Studio** opens a mix you can edit locally.

**Terminal-only check.** Run `pnpm demo -Check -Port 5307` from the root. Expect exit 0 and checks of 141 local files, 83 previews and restricted routes. This tests the packaged demo. For verdicts, use the [disconnected comparison](#open-the-hosted-demo) or [native verification commands](#verify-a-delivery-from-powershell).

The launcher checks [bundled files](demo/) against recorded hashes. The demo catalog is read-only. Local projects and favorites can persist on the device. Publishing, new payments and shared workspaces require [connected services](#connected-development-and-hosting). Explorer links require internet.

### Open the hosted demo

Go to [stemproof.vercel.app/#listen](https://stemproof.vercel.app/#listen) in desktop Chromium. No account, wallet, extension or install is required. For a completely disconnected check, download the files first.

1. In **Switch campaign**, select **Northstar Spring → Review offline**. Save both private WAVs, the Northstar Spring brief, the review kit and the offline verifier.
2. Close the dialog. Select **Northstar Winter → Review offline** and save just the Northstar Winter brief.
3. Disconnect. Open the downloaded verifier HTML directly in Chromium. Drop both WAVs, the Northstar Spring brief and `review-kit.spteam` together. Then drop **only** the Northstar Winter brief. Compare the results with the table above.

The kit bundles the policy and validator list for this example. In a client handoff, obtain those trust settings independently and confirm the brief with the client. A sender who chooses all the inputs can choose the question the verifier answers.

## Stellar 2026 features

**Can an editor prove a recording meets the client’s terms without revealing the musician’s fee?** Open [Developers → Version 4 test vectors](https://stemproof.vercel.app/#developers) and try **Matching brief**, then **Wrong brief**. The same receipt passes one check and fails the other. No wallet required. A full WAV review also checks the audio, signatures and settlement.

| What StemProof can do | How it works |
| --- | --- |
| [Prove private campaign terms](docs/acceptance/zk-compliance.md) | **Zero-knowledge proofs · Groth16, BN254 and Poseidon (CAP-74/75).** Check the fee floor, permitted edits and use date against a separate campaign commitment. Export a redacted receipt that leaves out the price, client name and agreement. |
| [Keep a negotiated payout confidential](docs/acceptance/zk-confidential.md) | **Confidential payments · ERC-7984, Noir and UltraHonk.** A scoped view key lets an authorized reviewer check the amount. Wallet addresses remain public. This experimental flow covers one recording. |
| [Sign long-lived licenses](docs/acceptance/cap87-pq.md) | **Hybrid post-quantum signatures · Ed25519 + ML-DSA-44 (CAP-87).** Musicians can bind a local signing key to their wallet and sign grants. The verifier checks the producer’s edition separately. |
| [Pay musicians in XLM or USDC](docs/acceptance/usdc-cap84.md) | **Multi-asset checkout and muxed treasury routing (CAP-84).** Settle up to 16 recording licenses in a single currency. A Stellar W-address lets a shared treasury distinguish each payee by routing ID. |
| [Give an editor a spending limit](docs/acceptance/cap71-smart-account.md) | **Passkey smart accounts (CAP-0071).** Set a campaign budget, per-order cap, expiry and allowed checkout contract. Revoke a delegate when the job ends. |
| [Let Music Supervisor buy within a brief](docs/acceptance/x402-agent-pay.md) | **Delegated payments · x402 / MPP.** Supervisor checks spending authority and signed rights, escalates exceptions for human review and quarantines inconsistent receipts. |
| [Find stems by sound](apps/workspace-service/README.md#supervisor) | **Machine-learning audio matching · CLAP.** Compare a reference clip with catalog recordings in a browser worker. The reference audio and its embedding stay on the device. |
| [Recover an interrupted purchase](docs/release/checklist.md#interrupted-order-on-stellar-testnet) | **Crash-safe checkout.** Save the transaction hash before broadcast. After a restart, recover the original order, retrieve the paid recordings and verify the WAV offline without paying twice. |
| [Preserve licenses across upgrades](docs/operations/fleet-upgrades.md) | **Governed contract upgrades (CAP-85/86).** Check orders, post-quantum keys and proof verification keys across a migration. The upgrade ran on an isolated Testnet fleet. Rollback was rehearsed locally. |

**Network and evidence.** The [2026 release](specs/stellar-2026-dual-network/plan.md) runs on Stellar Testnet only. Test assets have no cash value. The [evidence table](docs/release/checklist.md#eight-capabilities) identifies which features ran on earlier contracts and which checks ran locally. The two-master demo replays public XLM purchases.

### Eight checks you can run without a wallet

Open [Developers](https://stemproof.vercel.app/#developers) or the [local portal](http://127.0.0.1:5173/#developers) and select **Version 4 test vectors**. Each example runs the verifier in a browser worker. These are individual checks. A complete WAV review also requires the audio and independent review inputs.

| Select | Expected result | What the verifier establishes |
| --- | --- | --- |
| Hybrid grant | Pass · `PQ_MATCH` | Both signatures and the wallet binding verify for the local example grant. This example issues no license. |
| USDC treasury | Pass · `ASSET_MATCH`, `MUXED_PAYEE_MATCH` | The asset and full routing identifiers match the transfers at ledger 6447218. |
| Delegated purchase | Pass · `DELEGATION_VALID` | The certified purchase at [ledger 6452728](https://horizon-testnet.stellar.org/transactions/c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7) carries the expected delegate. This historical check cannot establish current authority. |
| No view key | Unknown · `VIEW_KEY_MISSING` | The amount remains undisclosed. |
| Matching key | Pass · `CONFIDENTIAL_MATCH` | The supplied opening matches this payment. |
| Wrong key | Fail · `CONFIDENTIAL_MISMATCH` | A different payment’s opening fails, even for the same amount. |
| Matching brief | Pass · `ZK_PROOF_MATCH` | The redacted proof matches the original brief commitment. |
| Wrong brief | Fail · `ZK_INPUT_MISMATCH` | A different commitment cannot reuse the same proof. |

![The Developers panel returns Pass and ZK_PROOF_MATCH when the redacted proof is checked against the original brief commitment.](docs/demo/private-brief.png)

*Keep the receipt loaded and select **Wrong brief**. Changing the commitment is enough to make the proof fail.*

### Private campaign compliance

A client can check that a negotiated payment satisfied a fee floor, the requested edits fit the signed permissions, and the use time falls inside the signed window. The musician signs the terms commitment. The buyer keeps the **pre-payment brief commitment** to check against the later export. The [circuit](circuits/private-terms/compliance.circom) uses Poseidon commitments and binds the order, recording grant, network and contract. Soroban checks the proof against a pinned verification key. The offline reviewer also checks the certified Stellar execution.

The redacted receipt omits the fee, fee floor, agreement, client name and view key. Wallet addresses, dates, granted flags, identifiers and recording digest remain visible. This experiment covers **one encrypted payment**. The Groth16 setup used one operator without an independent ceremony. Verify ownership and the final audio separately.

After the [source build](#build-from-a-clean-clone), run these five commands in PowerShell. No network connection or private credentials are needed. The files are published demo inputs.

```powershell
$proof = 'fixtures/compliance/studio.stpf'
./dist/stemproof.exe verify-compliance $proof --brief fixtures/compliance/studio.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-compliance $proof --brief fixtures/compliance/brief.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml

$receipt = 'fixtures/confidential/zk-studio.conf'
./dist/stemproof.exe verify-confidential $receipt --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/zk-studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
```

Expected exit codes in order are **0, 1, 2, 0, 1**. The first two commands change only the independent commitment. The last three use the same encrypted receipt. Only the matching opening reveals 70,000,000 stroops, or 7 test XLM. Keep real openings private.

Supply an independently reviewed policy and the matching validator file. The CLI, SDK and WASM accept these inputs at runtime. [Private receipt enrollment](specs/stellar-2026-dual-network/contracts/offline-evidence-v4.md) covers token formats, network selection, key rotation and the limits of the evidence. The packaged Studio and example reviewer use Testnet profiles.

### What ran on Stellar

The [hardened smart-account rehearsal](docs/acceptance/cap71-smart-account.md) used the unified checkout. A delegate [paid 1 test XLM](https://stellar.expert/explorer/testnet/tx/7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03) at ledger 6473284. Separate signed simulations rejected a direct transfer and invalid passkey origins. Older smart accounts cannot upgrade in place. Revoke their delegates and deploy a new account before further spending.

Each link below opens a historical Testnet transaction. These runs used different deployments. The unified Studio contract has its own [deployment record](fixtures/trust/v4-deployment.json). The USDC treasury rows describe one transaction. The Supervisor three-payout purchase is distinct from the delegated example above.

| Capability | Earlier contract | Dec 2026 · ledger · transaction | Local check and limit |
| --- | --- | --- | --- |
| [Hybrid signatures](docs/acceptance/cap87-pq.md) | `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` | 25 · [6441039 · d00a65a4](https://horizon-testnet.stellar.org/transactions/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6/operations) | Registered and inline keys in one checkout. Local tests bind the key and grant and verify hybrid editions separately. |
| [USDC](docs/acceptance/usdc-cap84.md) | `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` | 26 · [6447218 · 9e96296c](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | Three payments of 10,000 units each on `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Fee of 146,192 test XLM stroops. This used the raw-digest pilot before the SEP-53 deployment. |
| [Multiplexed treasury](docs/acceptance/usdc-cap84.md) | Same treasury and checkout as the USDC row | 26 · [6447218 · 9e96296c](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | Full routing IDs 70001, 70002 and 70003. Local verification rejects an altered ID. |
| [Passkeys](docs/acceptance/cap71-smart-account.md) | `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V` | 26 · [6448917 · c8051778](https://horizon-testnet.stellar.org/transactions/c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c/operations) | Delegated spend of 10 out of 15 test XLM. Local contract tests reject revoked, expired and over-budget authority. |
| [Supervisor](docs/acceptance/x402-agent-pay.md) | Same checkout as the passkey row, different account and order | 26 · [6452995 · 7710705d](https://horizon-testnet.stellar.org/transactions/7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358/operations) | Three payments of 2 test XLM. Local tests check receipt acceptance, quarantine and human approval boundaries. |
| [Confidential payment](docs/acceptance/zk-confidential.md) | `CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK` | 26 · [6457438 · 34e6cfb0](https://horizon-testnet.stellar.org/transactions/34e6cfb037801096010da35a8f5dbd5b0e0bfa14f0e6c57fb875dd418fdb6369/operations) | This payment's opening stays private. The separate demo receipt covers matching, missing and incorrect keys. Wallets remain public. The integration is experimental. |
| [ZK compliance](docs/acceptance/zk-compliance.md) | `CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK` | 26 · [6458143 · 0be318a8](https://horizon-testnet.stellar.org/transactions/0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674/operations) | The redacted export matches the prior commitment and rejects a different brief. Groth16 used a single-operator setup without an independent ceremony. |
| [Governed upgrades](docs/operations/fleet-upgrades.md) | `CDBPXTZ4PSMPJ5RTN4B4EDABXF4DTS2DHPX5WPZ3IVQARLSBUAIS77LH` | 27 · [6464265 · fb220798](https://horizon-testnet.stellar.org/transactions/fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b/operations) | Isolated historical fleet. Local dry run checked three orders, three PQ keys, three verification keys, replay and archived reports. Rollback ran only on the disposable host. |

### What changes for a producer

**Musician.** An optional local ML-DSA-44 key supplements the wallet signature on a public grant. The current Studio checkout includes the public key inline. The earlier registry run also exercised registered keys. A hybrid grant alone cannot satisfy a policy that requires a hybrid edition.

**Producer.** A passkey account can authorize a delegate for one campaign, allowlisted checkout, asset, budget, per-order cap and expiry. A request that needs additional rights or exceeds authority goes back to a person. An inconsistent payment receipt goes into quarantine. The [passkey](tests/e2e/smart-account.spec.ts) and [Supervisor](tests/e2e/supervisor-x402.spec.ts) tests exercise these boundaries.

**Editor.** CLAP matches a reference clip to catalog recordings using 512-value audio embeddings. The browser processes a mono 48 kHz reference locally. The reference clip and its embedding stay on the device. Metadata search remains available without the optional model. Signed edit permissions still determine which matches can be used.

In one [desktop Chromium rehearsal](apps/workspace-service/README.md#supervisor) with the encoder served over loopback, local matching took 2,408 ms cold and 1,353 ms warm. These timings describe that machine and catalog. The separate [optional AI tools](#supervisor-chat) have their own data-sharing rules. One Agent request timed out. Direct model listening is disabled.

**Operator.** The fleet rehearsal checked continuity for three orders, three post-quantum key records and three proof verification keys. Replaying preserved orders returned `AlreadySettled`. The [upgrade procedure](docs/operations/fleet-upgrades.md) applies to opted-in deployments. No production upgrade or rollback was performed.

## Stellar Testnet evidence

### Recovery and delivery on December 27

[Unified v4](fixtures/trust/v4-deployment.json) runs on Stellar Testnet under `testnet-p30-20261227-v4`, contract `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ`. The [deployment transaction](https://horizon-testnet.stellar.org/transactions/164910b728cd5d3fe40b4da90928134cbb72c3649f60c5f887a2ba6d5740b1f6) reached ledger 6468392. The optimized WASM SHA-256 was `88c94ea22e54eed12efaff605e7ac0c49fd7d917258c8700ceb61dac66e60449`.

| Rehearsal | Payouts in test XLM | Fee in stroops | Delivery result |
| --- | --- | ---: | --- |
| [Unified v4 · 6470076](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) | 1 + 2 + 3 | 54,699 | One recovered order and one confirmation event. The archive supplied 221,757 bytes of proof. |
| [Three-slot checkout · 6471170](https://horizon-testnet.stellar.org/transactions/ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3/operations) | 2 + 3 + 4 | 7,740,378 | Three payout CSVs matched settlement. The archive supplied 189,945 bytes of proof. |

Both transactions paid the 100-stroop base inclusion fee (no surge pricing). The ~141.5x spread came from Soroban resource rent: the older `testnet-p30-20261218-v2-1` instance and its 13,287-byte WASM were archived and auto-restored inline (7,704,527 stroops in rent, 99.54% of the fee), whereas `testnet-p30-20261227-v4` was already live (26,549 stroops in rent).

**Failure and recovery.** The [recovery harness](apps/workspace-service/test/recovery.live.mjs) first stopped the collector. Receipt registration failed before broadcast. With collection restored, the buyer paid once. The harness simulated closing the app before order registration. Recovery reconciled the existing transaction, denied all three unauthenticated original requests and served all three signed buyer requests. The CLI, WASM and disconnected Chromium verified the result. In the separate three-slot run, native and browser reports matched exactly. Changing just the campaign produced `CAMPAIGN_MISMATCH` while settlement remained valid.

The [release audit](docs/release/checklist.md) records account balances and a separate earlier transaction that settled before its browser run timed out. These tests used disposable accounts and storage. The v4 delivery preceded final UI and packaging adjustments. Their WAVs stayed private. Use the packaged Spring and Winter masters to reproduce the offline decision.

**Earlier Phase 11 rehearsal · 27 December 2026.** On local `main` at `1708049` with uncommitted Phase 11 changes, the [interrupted checkout](docs/acceptance/gate-a-recovery.md) paid three musicians 1, 2 and 3 test XLM at ledger 6469604. [Check the transaction](https://horizon-testnet.stellar.org/transactions/02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447) and compare the balances. A [separate Studio purchase](docs/demo/rehearsal.md) reached verified delivery at ledger 6469674. The [eight-capability checklist](docs/release/checklist.md) distinguishes earlier Testnet contracts, local checks and review limits. The public demo replays the December 18 purchases offline.

[Replay the confidential checkout](docs/acceptance/zk-confidential.md) to verify a negotiated Testnet payout with a scoped opening. This experimental single-recording flow uses encrypted offers and UltraHonk ZK. Wallets remain public. The three-musician Spring and Winter purchases used public XLM payments.

### Follow one checkout to three musicians

[Trace Spring through the code](docs/release/spring-trace.md) from signed grants to three transfers and the offline campaign decision. Each step links its fixture and regression test.

Open [Northstar Spring on Stellar Expert](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) or the [Horizon transaction record](https://horizon-testnet.stellar.org/transactions/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761). The [signed order](fixtures/receipts/a/order.json) identifies the payer and expected recipients. The [archived proof](fixtures/receipts/a/proof.json) lets you check the invocation and transfer events without either website.

| Recording | Payout account | Test XLM | Stroops |
| --- | --- | ---: | ---: |
| [Drums](fixtures/audio/drums.wav) | `GABFKLUOACNTKUVP5QKQD6IU6FZRQCYBUQNEMBMKFPUJVCY2PYA22H3A` | 2 | 20,000,000 |
| [Bass](fixtures/audio/bass.wav) | `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 3 | 30,000,000 |
| [Keys](fixtures/audio/keys.wav) | `GD2S77FK4PCSCHRAYFZ5GA7DMF3LZ37CEM34TYKHKVYMJNECUQYRDQCY` | 4 | 40,000,000 |
| **Total** | **Three transfers in one checkout** | **9** | **90,000,000** |

![Master A receipt on Stellar Testnet showing matched transfers of 2 XLM for drums, 3 for bass and 4 for keys.](docs/demo/spring-receipt.png)

*Open **View receipt** on [Master A](https://stemproof.vercel.app/#listen). Expand **Network and transaction details** to match ledger 6301558 and the shortened hash against the full Spring transaction hash below.*

~~~text
dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761
~~~

The Spring transaction fee was another 171,779 stroops. The same three grants were used for [Winter’s separate order](fixtures/receipts/b/order.json). Each campaign has its own payment, committed terms and signed edition.

~~~powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe proof fixtures/receipts/a/order.json --proof fixtures/receipts/a/proof.json @trust
~~~

Compare the returned `transfers` with the table. Substitute `fixtures/receipts/b/proof.json` while keeping order A. The CLI rejects the pairing with `WRONG_ORDER` even though all three payees and amounts agree.

### Purchases and deployments

All rows below are successful **Stellar Testnet** transactions from December 2026. Each shortened hash links to the full explorer record. The [transaction log](docs/release/transactions.md) records fees, accounts and rehearsal conditions.

| Purchase | Ledger | Transaction | What it demonstrates |
| --- | ---: | --- | --- |
| Dec 18 · Spring | 6301558 | [`dee93ffafa…986e2761`](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | Master A, three payouts |
| Dec 18 · Winter | 6301576 | [`699aa323ef…916b72ee`](https://stellar.expert/explorer/testnet/tx/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | Master B, identical audio, different scope |
| Self-owned drums | 6311881 | [`25cee31772…9c718627`](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) | 0 for the buyer’s drums, 3 and 4 to external wallets |
| Dec 19 · Multitrack | 6334243 | [`6963f42b9b…173ee50b`](https://stellar.expert/explorer/testnet/tx/6963f42b9b575c0134a7303c31b349ddc5222765d41efd47899e85cd173ee50b) | Five clips, four licenses, four 2 XLM transfers to three wallets |
| Dec 21 · Private offer | 6360708 | [`870491270f…789f8c37`](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) | 2 for drums, 2 for bass, 7 for negotiated keyboard rights |

| Protocol 30 checkout | Soroban contract ID |
| --- | --- |
| [Studio · unified v4](packages/stellar/src/deployment.ts) | `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ` |
| [Archived standing and private offers](fixtures/trust/private-deployment.json) | `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7` |
| [Archived multitrack](packages/stellar/src/deployment.ts) | `CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF` |
| [Guided pair and self-owned drums](fixtures/trust/deployment.json) | `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` |

Use each purchase’s own policy. The [contract build](scripts/build-contract.ps1) compares optimized WASM and interfaces with the recorded deployments. A Testnet reset can affect explorer history and live contracts. Keep the original evidence and trust files for replay and [recheck the deployment](docs/release/deployments.md) before new purchases.

## Engineering evidence

[Latest successful main runs](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml?query=branch%3Amain+is%3Asuccess) · [Architecture](#architecture) · [Trust assumptions](#trust-assumptions) · [Reproduce the checks](CONTRIBUTING.md)

### Measured results for 21303ac

The [hosted verification run](https://github.com/zaikaman/StemProof/actions/runs/52203153761) covers [21303ac](https://github.com/zaikaman/StemProof/commit/21303acb5b80cef9a5bc088489ffb4f23db8b3f3). See the [test report](docs/release/testing.md) and [production checks](docs/release/checklist.md) for the earlier [d21b65a](https://github.com/zaikaman/StemProof/commit/d21b65a41b83940e58c58c166c858a09bd6cf592) Phase 12 baseline. The results below describe `21303ac` and its fixtures. They are not a guarantee for later commits or other hardware.

| Check | Recorded result |
| --- | --- |
| Contract behavior | 12/12 invariants. Both compiled arrangement variants tested for exact transfer authorization, settlement, rollback, replay and private permissions. |
| Correctness | 208 Rust tests, 873 Vitest cases, 93 Chromium journeys with zero skipped or flaky cases. All 53 public WASM exports exercised. |
| Cross-platform agreement | All 59 adversarial cases produced matching CLI, WASM and SDK reports. |
| Offline benchmark | Zero HTTP(S) and WebSocket attempts. First check 517 ms. Five warm checks ranged from 185 to 447 ms. |
| Reproducibility | Two independent Windows builds with opposite Git line-ending settings matched all nine artifacts and both lockfiles. |
| Static checks and dependencies | Root and workspace types passed. Lint found zero warnings or errors across 703 files. Dependency and secret scans passed. |
| Coverage | Native Rust lines 97.88%. Merged TypeScript lines 93.82%, branches 85.68%, functions 95.23%, statements 92.74%. |
| Mutation testing | Contracts caught 315/324 viable mutations. Selected Rust modules caught 93.54%, including settlement 42/50. TypeScript detected 1,073/1,079. Five TypeScript mutations survived and one lacked coverage. |

**Capacity and costs.** At 16 grants, the local Soroban host estimated 62,620 transaction bytes for registered keys and 83,612 for inline keys. This used a test asset and simulated authorization. These estimates describe checkout size. See the [Testnet receipts](#recovery-and-delivery-on-december-27) for fees actually paid. Run `node scripts/checkout-costs.mjs` after building for the resource report.

**Production checks (d21b65a).** After the December 27 deployment, the backend returned 200 for [stemproof-backend-aeb5366dd044.herokuapp.com/ready](https://stemproof-backend-aeb5366dd044.herokuapp.com/ready). The [base](https://stemproof.vercel.app/api/v2/capabilities) and [arrangement](https://stemproof.vercel.app/api/v3/capabilities) endpoints reported read, publish, checkout and recovery ready. All eight developer examples returned the expected reasons. Changing the campaign failed scope while settlement passed. The page fit 320 and 1440 px widths. The live verifier, offline Studio and Windows CLI downloads matched the hosted build manifest. The full 93-case browser suite ran on the built application. The separate UI review sampled 45 states at 320, 390, 768 and 1440 px in both themes, including keyboard focus and status labels. No physical screen reader was used.

**Scope of these results.** The project team ran these functional checks on controlled inputs. Mainnet readiness and independent security review remain outside their scope.

### Implementation and regression tests

| Area | Implementation | Regression tests | Recorded evidence |
| --- | --- | --- | --- |
| Campaign-specific offline verdicts | [Campaign scope](crates/verification/src/scope.rs) | [Scope tests](crates/verification/tests/scope.rs), [parity cases](tests/parity/review.test.ts) | [Spring trace](docs/release/spring-trace.md), `verification-matrix.json` |
| Audio reproduction and tamper detection | [Audio verification](crates/verification/src/reproduce.rs), [mix renderer](crates/audio/src/render.rs), [recipe](crates/audio/src/recipe.rs) | [Verification gaps](crates/verification/tests/gaps.rs), [audio gaps](crates/audio/tests/gaps.rs), [tamper cases](tests/parity/tampered.test.ts) | `verification-matrix.json` |
| Evidence, signatures and package integrity | [Evidence parser](crates/package/src/evidence.rs), [signatures](crates/package/src/signatures.rs), [digests](crates/package/src/digest.rs), [agreements](crates/verification/src/agreements.rs) | [Package coverage](crates/package/tests/coverage.rs), [package limits](crates/package/tests/limits.rs), [identity](crates/verification/tests/identity.rs) | `stemproof-mutation-<sha>` |
| Atomic checkout and three payouts | [Checkout contract](contracts/checkout/src/lib.rs), [settlement](contracts/checkout/src/settle.rs) | [Atomicity](contracts/checkout/src/test_atomicity.rs), [compiled arrangement contracts](contracts/arrangement/src/test.rs) | `contract-invariants.json`, [Testnet transactions](docs/release/transactions.md) |
| Reproducible builds and browser journeys | [Verify workflow](.github/workflows/verify.yml), [quality harness](scripts/quality.mjs) | [Quality tests](scripts/quality.test.mjs), [browser journeys](tests/e2e) | [Verified build 21303ac](https://github.com/zaikaman/StemProof/actions/runs/52203153761), `report.json` |
| Mutation gates on critical logic | [Mutation merger](scripts/mutation-merge.mjs), [Stryker config](stryker.config.mjs) | [Merge tests](scripts/mutation-merge.test.mjs) | `stemproof-mutation-<sha>` |

For newer revisions, match the run SHA to your checkout. The **quality-report** summary shows compiled contract checks and separate mutation results for contracts, selected Rust modules and Studio. It checks whether independent Windows jobs with opposite Git line-ending settings produced identical bytes and whether the downloaded `stemproof-build` artifact matches the manifest for all nine outputs and both lockfiles.

## Build and verify locally

### Build from a clean clone

The optional source rebuild targets **Windows x64**. Install Git, PowerShell 7 (`pwsh`), MSVC C++ Build Tools with the Windows SDK, rustup, Node.js 24.x and pnpm 10.22.0. The [Rust toolchain file](rust-toolchain.toml) selects Rust 1.93.0, `wasm32v1-none` for Soroban and `wasm32-unknown-unknown` for the browser.

Install **Stellar CLI 30.0.1** and **wasm-bindgen CLI 0.2.130** using the [Windows downloads and checksums](docs/build/toolchain.md). Put the executables on `PATH` or in `$env:LOCALAPPDATA\StemProof\tools\bin`. You can stop before the exnode instructions for this demo.

Run these setup commands in PowerShell with network access.

~~~powershell
git clone https://github.com/zaikaman/StemProof.git
Set-Location StemProof
rustup show active-toolchain
cargo fetch --locked
pnpm install --frozen-lockfile
~~~

**Rebuild and open the source preview.**

~~~powershell
pnpm demo:source
~~~

It builds the contracts, native verifier and browser apps, checks the deployment hashes, replays the archived multitrack purchase and opens [the comparison on localhost](http://127.0.0.1:5173/#listen). Leave the terminal running. Press Ctrl+C to stop.

After browser, WASM or catalog changes, run `pnpm demo:package` to refresh the bundled snapshot, its checksum and [license notices](demo/notices.zip). The fast launcher uses that snapshot until you rebuild it. The native CLI is available through the source build.

| If you want to… | Use |
| --- | --- |
| Choose another port and open the browser yourself | `pnpm demo -NoOpen -Port 5307`, then [open the comparison](http://127.0.0.1:5307/#listen) |
| Check the packaged walkthrough, Studio and disconnected verifier | `pnpm exec playwright install chromium` once, then `pnpm demo -BrowserCheck -Port 5307` |
| Smoke-test the full source build and served files | `pnpm demo:source -Check -Port 5307` with Playwright Chromium installed |
| Use a standalone file after building | Open `dist/product/offline/verifier.html` or `dist/product/offline/studio-offline.html` in Chromium |
| Check a master from a script | Run [the native verifier](#offline-rehearsal) at `dist/stemproof.exe` |

The build resolves Cargo dependencies offline. If it reports a missing crate, repeat `cargo fetch --locked` online. For a CLI mismatch, check `stellar --version` and `wasm-bindgen --version` against the pins above, including any copies in the local tools directory.

## Offline rehearsal

![Disconnected verifier with the Northstar Winter brief. Master B passes. Master A fails Campaign and rights while its audio, signatures and Stellar settlement pass.](docs/demo/winter-offline.png)

*With Winter selected, open **Checks** for Master A. Only the campaign fails. Select Master B to see the file the editor can deliver.*

### Verify a delivery from PowerShell

After building, run these checks from the repository root. Verify A against Spring and Winter, then B against Spring and Winter. Expect exit codes **0, 1, 1, 0**. The two mismatches are intentional.

~~~powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/b.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/b.json @trust --json
~~~

In the `stemproof/review/1` JSON, inspect `overall`, then `findings` for each check. Compare `context.masterDigest`, `context.editionDigest`, `context.txHash` and `context.transfers` across masters. Both A and B have the following [stereo PCM digest](crates/audio/src/pcm.rs).

~~~text
26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89
~~~

That digest covers the audio format domain, frame count and samples. The complete WAV files differ because they carry different evidence. Here are selected fields from the native reports with the Spring brief. Each row checks a separate purchase.

| Master | `context.editionDigest` | `overall` | Selected reasons from `findings` |
| --- | --- | --- | --- |
| A | `4215e8e11de76691e03fda2fc230d5344e4e658af0f906c69ffd10cbb241989f` | `pass` | `PCM_MATCH`, `EDITION_VALID`, `SCOPE_MATCH`, `TRANSFERS_MATCH` |
| B | `65cd58eaf9b94400b275276d2b750cf590699982502e9ef67cf28e2d019d95e3` | `fail` | `PCM_MATCH`, `EDITION_VALID`, `CAMPAIGN_MISMATCH`, `TRANSFERS_MATCH` |

On Master B, the scope check flags all three recordings. The signatures, edit permissions and payouts still pass. With the Winter brief the same file passes. Each master keeps its own edition digest and transaction hash across both checks.

| Try this file with the Spring brief | Result | What to inspect |
| --- | --- | --- |
| [`masters/a.wav`](fixtures/masters/a.wav) | Pass · 0 | `PCM_MATCH`, `SCOPE_MATCH` and `TRANSFERS_MATCH` |
| [`masters/b.wav`](fixtures/masters/b.wav) | Fail · 1 | `CAMPAIGN_MISMATCH` alongside `TRANSFERS_MATCH` |
| [`tampered/sample.wav`](fixtures/tampered/sample.wav) | Fail · 1 | `PCM_MISMATCH` at frame 1, channel 0. Payment still passes. |
| [`tampered/receipt.wav`](fixtures/tampered/receipt.wav) | Fail · 1 | `WRONG_ORDER` despite matching audio |
| [`masters/stripped.wav`](fixtures/masters/stripped.wav) | Unknown · 2 | `EVIDENCE_MISSING`. The samples alone cannot identify the purchase. |
| Same file with [`a.stpf`](fixtures/masters/a.stpf) | Pass · 0 | `BACKUP_USED`. The supplied backup establishes which purchase was checked. |
| [`masters/recut.wav`](fixtures/masters/recut.wav) | Pass · 0 | Six seconds, a different signed edition and the original Spring payment |

~~~powershell
./dist/stemproof.exe verify fixtures/masters/stripped.wav --backup fixtures/masters/a.stpf --brief fixtures/briefs/a.json @trust --json
./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust
~~~

The [rehearsal script](scripts/rehearse-phase2.ps1) asserts the payouts, both campaign directions, swapped proofs, a changed sample, reordered events and an incorrect network. For automation, treat **only exit 0** as a pass. Exit 1 means a contradiction or malformed data, 2 means incomplete evidence, and 3 means a usage or I/O error.

### Check a multitrack purchase and an exact cut

~~~powershell
pnpm demo:arrangement
~~~

The [replay](scripts/fixtures/replay-arrangement.mjs) rebuilds a five-clip mix from three mono recordings and one stereo recording. It checks the [archived purchase](fixtures/receipts/arrangement), prints four transfers to three wallets and compares native and WebAssembly reports. It also tests a changed sample, missing or damaged evidence and a different campaign.

Open `dist/product/offline/verifier.html`. From `dist/arrangement` load `master.wav`, `master.stpf`, `policy.json` and `validators.toml`. Try the generated client briefs one at a time.

| Brief | Client instruction | Expected result |
| --- | --- | --- |
| `rehearsal-pass.json` | Deliver this approved edition at its exact length | Pass |
| `rehearsal-fail.json` | Deliver it one frame shorter | Fail |
| `rehearsal-unknown.json` | Require the latest online decision | Unknown offline |

The payment passes in all three cases. At 48 kHz, even a one-frame duration discrepancy is enough to fail an exact delivery instruction.

## Work with a new campaign

Use the [hosted Marketplace](https://stemproof.vercel.app/#marketplace) or [start the connected services](#connected-development-and-hosting). Browsing and auditioning are wallet-free. Publishing, buying and signing an edition require a Testnet wallet. **Signing a new checkout submits a real Testnet transaction.**

### Publish a recording

A stem is an individual part of a mix, such as a drum track or a keyboard line. In **Publish**, choose audio you control. Review the preview and local estimates for tempo, key, energy and loudness. Set a price in XLM, UTC validity window and permitted edits. Sign the standing grant with the payout wallet. A standing grant lets a producer buy within those terms without waiting for the musician to sign every order.

The public catalog serves marked previews. The service gates access to the full-quality originals. In **Dashboard**, inspect listings, unlist or replace terms, follow sales to the explorer and export the payout history. [The dashboard rehearsal](docs/acceptance/review-decisions.md) compares catalog records with actual Testnet balance changes.

### Find compatible parts

Filter by pack, BPM, key, channel count, price and rights. Save favorites or collections and choose **Add to Studio**. The [72-recording demo catalog](fixtures/audio/README.md#arrangement-packs) includes **Night Ferry** for aligned house parts and **First Session** for a multitrack checkout.

[![Night Ferry in Marketplace. Cabin Lights, Slipstream and Pier Four share a tempo of 124 BPM and the key of A minor. Cabin Lights locks gain and fades.](docs/demo/night-ferry-marketplace.png)](https://stemproof.vercel.app/#marketplace)

*Choose **Night Ferry** under **Musical pack**. The three parts fit together musically. Only Cabin Lights restricts gain and fades.*

Try **Golden Chords** for a concrete licensing problem. Its public grant excludes recuts. A producer who owes the client a six-second bumper can choose **Find compatible** to replace the recording across its clips, or negotiate a new grant. The signed permissions determine whether an edit qualifies. A musical match alone cannot authorize it.

### Studio

Arrange mono and stereo parts on a waveform timeline. **Layer** adds a mixer channel. **Repeat** adds a clip. Set source ranges, start times, gain, pan, mutes and linear fades. Use Space, Solo and Loop to hear a passage, then **Render draft** to hear the deterministic export. Monitoring choices stay out of the render. A draft carries no proof of payment.

![Studio timeline with two Pier Four clips, one Slipstream clip and a later entrance for Cabin Lights. Review licenses shows 9.5 XLM.](docs/demo/night-ferry-studio.png)

*Four clips, three licenses. Repeating Pier Four adds a second kick pattern to the mix. The quote stays at 9.5 test XLM because Studio prices each recording once.*

| Studio limit | Value |
| --- | --- |
| Draft | 32 source recordings, 64 channels, 512 clips |
| Audio | Up to 120 seconds, 128 MiB of decoded source PCM and a bounded render workload |
| Licensed checkout | 1–16 distinct recordings, at least one paid external recording |
| Master | 48 kHz, stereo, signed 16-bit PCM WAV |

Studio preserves 48 kHz PCM16 mono and stereo WAVs. Other supported imports are converted to mono. Use **Register as mine** only for recordings you control. For a licensed purchase, resolve local clips to signed catalog recordings. A license follows a distinct recording across the mix. Repeating it can require extra permissions but does not add another charge.

### Score a commercial

1. Load a browser-decodable MP4 or WebM up to 120 seconds. The [test cut](tests/e2e/picture.mp4) changes color at two seconds and has a tone for checking the original soundtrack.
2. Scrub the filmstrip, place a **Scene** or **Beat** marker and use **Snap clip** to align a musical entrance. Toggle **Mute original** to hear the score alone.
3. Select a speech range in **Voiceover ducking** and choose how much gain to keep. The range is manual. Studio checks the edits needed for a partial dip, including cuts and fades.
4. **Export cue sheet** saves credits, clip positions, source ranges, channel settings and markers as JSON in 48 kHz frames. Save it before reloading or replacing the picture. Video and markers stay in the session.

The master ends with the last music clip and excludes the film’s original audio. The verifier checks the soundtrack WAV. The picture, rendered video and cue sheet are outside that verdict.

### Request permission for a campaign

A musician can make a buyer-specific offer without changing the listing for everyone else.

1. The producer enters the client and campaign in **Review licenses**, selects **Request permission**, and proposes rights, dates and a price.
2. The musician opens **Dashboard → Open private requests**, reviews the scope, then declines, accepts or signs a counteroffer.
3. The producer uses **Check replies** in the same project and inspects the revised terms and payout before approving checkout.

In the [two-wallet rehearsal](docs/acceptance/private-permissions.md), the musician published a fresh Golden Chords listing for 3.5 test XLM. The buyer offered 6 for recut rights. The musician countered at 7. The [settled order](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) paid **2 + 2 + 7 = 11 test XLM** plus a network fee. The counteroffer replaced the public price for that recording. The conversation and agreement text stayed off chain.

To try both roles, use two browser profiles and publish your own listing. The seeded musicians have no operator waiting to reply. The private order’s local files are excluded from the public clone.

### Checkout and recovery

1. **Review licenses.** Import the client brief or enter the campaign, recipient and intended UTC use. The license start is inclusive and the end is exclusive. Check every grant, payee and price. A buyer-owned recording contributes zero XLM and creates no self-transfer.
2. **Sign once for the checkout.** The wallet authorizes the ordered selection and external transfers. Studio separately tracks transaction confirmation, receipt collection, original downloads and the final edition signature.
3. **Prepare master.** Archive evidence can take several minutes. Studio checks each original against its signed fingerprint. Sign the completed edition and download the verified WAV and matching evidence.
4. **Resume delivery if interrupted.** Open **Orders** with the paying wallet and recover the existing purchase. Check its transaction before considering another checkout. In the negotiated rehearsal, receipt registration initially failed after payment. The operator fixed the service origin and [recovered the original transaction](docs/acceptance/private-permissions.md) without paying twice.

### Supervisor chat

Open **Supervisor** in the sidebar of a configured workspace. Try this brief.

> Find a 30-second energetic ad bed at 110–130 BPM for at most 12 test XLM. Bring in drums at the 18-second reveal. I need trims, repeats, fades and a six-second recut.

Review **Edit constraints**, confirm the intended date and compare playable options. Ask a follow-up like “Make it slower” or “License these tracks for me.” **Build this mix** creates a separate draft. Review the terms before signing or confirm a purchase with an active, bounded agent budget. Chat messages alone never authorize spending. For a synced mix, try “Lower the music under the voiceover from 3 to 7 seconds to 40 percent.” Compare the proposed audio. Optional Agent mode applies valid edits with one Undo per change.

Use **History** to reopen or delete conversations saved in this browser. **Search again** checks the current catalog. The AI receives your message, up to 12 recent messages, public preview details and the Studio track count. Keep private information out of chat.

The producer controls permission requests, signing, payments and sharing. Supervisor cannot grant rights or change a verification result. The reference matcher runs locally. Optional critique sends measurements, PDF analysis sends text, artwork analysis sends a reduced image and video analysis sends the MP4 **including its soundtrack**. Direct model listening is disabled. Use authorized, nonconfidential material. Scene estimates need review and provider retention remains unverified. See the [measured results and limitations](apps/workspace-service/README.md#supervisor).

## Deliver a specific commercial edition

A client can have the right campaign license and still receive the wrong cut. A 15-second master and its six-second bumper can share a purchase. Each has its own edit recipe, audio, signature and edition digest.

In **Studio → Licensed export → Create a commercial edition**, audition an edit before choosing **Sign and verify edition**.

| Edition | What Studio changes |
| --- | --- |
| 30, 15 or 6 seconds | Selects a window that fits inside the master |
| Instrumental | Mutes recordings you identify as vocals |
| Clean version | Silences selected recordings over a chosen interval |
| Voiceover bed | Halves channel gains |
| Alternate ending | Fades clips in the final two seconds of the master |

Every recording must permit recuts. Studio also checks the individual trims, offsets, gain changes, fades, mutes, repeats and pan changes. A permitted edition reuses the original purchase. A blocked edit requires a different edit or new terms and checkout. Listen across the boundaries. The controls cannot detect lyrics or extract a vocal from a mixed recording.

### Rehearse the delivery matrix offline

1. In **Verify**, load [Spring’s brief](fixtures/briefs/a.json), the [policy](fixtures/trust/policy.json) and [validators](fixtures/trust/validators.toml). Open **Check a folder of masters** and select `fixtures/masters/a.wav` and `fixtures/masters/recut.wav`. Both pass for Spring.
2. Acting as the client, open **Choose editions for delivery**. Exclude the full master. Name the recut **Bumper**, require six seconds and choose **Approve for delivery**. Download `delivery-brief.json`.
3. Load that file as the new brief. The full master is now excluded. The bumper qualifies. Both still show the same valid payment. Rename either file and repeat.
4. Use **Open result** for details or **Export combined report (JSON)** for the whole folder. For separate evidence files, use matching WAV and `.stpf` names for automatic pairing or **Attach evidence** to select a backup manually.

The [brief format](crates/verification/src/brief.rs) supports a campaign alone (`stemproof/brief/1`) or 1–64 named editions (`stemproof/brief/2`). Each edition pins a digest, frame count at 48 kHz and approval state. Only `approved` can pass. `changesRequested` fails. `pending` and `currentRequired` remain unresolved offline.

**The delivery brief is an unsigned client instruction.** Confirm it through an independent channel. Anyone can create a different brief that asks for a different cut.

### Share a client review

After **Render draft**, open **Client review** to share a 72-hour listening link. A reviewer can compare versions, comment at a timestamp and approve or request changes without a wallet. Open **Review inbox** to refresh activity and return to the relevant point in a mix. Draft approval applies to that listening copy.

For a verified export, choose a separate licensed link for 1, 3 or 7 days. Confirm the recipient may receive the originals and agreements. Each edition has its own history. Use **Check latest decision** before delivery. From **Decision history**, keep the signed JSON and the reading PDF. A [decision receipt](docs/acceptance/review-decisions.md) records what the service saw at that time. Names are self-reported and a later decision can supersede it.

Anyone holding a link can use it until expiry or revocation. Revoking access cannot recall downloaded copies. In **Delivery → Verify this edition**, choose **Use my own brief** and compare **View input identifiers** with trusted copies of the policy and validators.

### What to keep and who should receive it

| File | Purpose and handling |
| --- | --- |
| Listening WAV | Playback and authorized distribution. Keep its matching evidence for verification. |
| Private `.stpf` or delivery ZIP | Contains original recordings and agreements. Share only with authorized reviewers. The guided demo’s private WAVs embed evidence directly. |
| `brief.json` or `delivery-brief.json` | The client supplies the intended campaign, recipient, use time and optional edition requirements separately. |
| `policy.json` and `validators.toml`, or `.spteam` | The reviewer chooses trusted signers, deployment and validator settings. Match the purchase’s network and ledger range. |
| PDF and JSON findings | Save a readable record and machine-readable results. Reports can expose identifiers, payment details and private terms. Retain the source evidence for a fresh check. |

### Manage several cuts for one client

Open **Campaigns → New campaign**, import the brief, record a budget and start a mix for each cut. Compare campaign and recipient IDs under **Rights** when titles overlap. **Music** totals settled external transfers for this wallet, excluding network fees. **Deliverables** separates drafts and editions so a recut does not count as another purchase.

Refresh **Reviews** before relying on a decision. **Export evidence** collects purchase data, available settlement proofs and loaded decision receipts. Download each WAV and private backup separately. Budget, requirements and activity belong to the workspace. A download request in that history cannot establish client receipt.

### Return to a project

Use **Mix projects → Save version** before a major change. Compare the arrangement and brief side by side. **Restore** replaces the working draft. **Duplicate** starts an independent copy without payment rights. **Projects** finds saved work and **Library** finds purchases for the paying wallet.

- **Drafts.** Guests save locally in IndexedDB. A portable `.spmix` is unencrypted and can include local audio and catalog previews. Back up before clearing storage or removing unused recordings.
- **Wallet sync.** Signing the account challenge opens the wallet workspace. Choose whether to copy guest work. Wait for **Saved to account** before switching devices with the same external wallet. If devices diverge, review which workspace to keep. The service manages the encryption keys and can read synced work. The browser keeps a readable cache.
- **Orders.** Save an encrypted `.sporder` from checkout or **Library → Backups and recovery**. Keep the passphrase separately. Restoring requires the paying wallet, available originals and settlement evidence. A backup cannot restore the wallet key. The built-in Testnet wallet stays in its browser profile.
- **Editions.** Retain each signed WAV and sidecar pair. A purchase backup alone cannot restore every locally saved edit recipe and signature.

See the [multitrack continuity rehearsal](docs/acceptance/multitrack-continuity.md) and [workspace sync design](apps/workspace-service/README.md#encrypted-studio-sync).

## Developer platform

In the local demo, open **Developers → Version 4 test vectors**. Run the USDC treasury check, inspect the routing result and try the confidential receipt with a missing, matching or incorrect key. Each example checks one claim with the same WASM verifier used by the [SDK](sdk/README.md). Only a full review with the independent brief can clear a WAV for delivery.

Start with the [packed SDK examples](sdk/README.md#standalone-checks). Follow the [architecture decisions](docs/architecture-decisions.md) from wallet authorization to offline review. See [contribution checks](CONTRIBUTING.md) and [private security reporting](SECURITY.md).

An asset library imports a WAV for Northstar Winter. The payment is genuine, but the producer sent the Spring license. **How does the library catch that before an editor publishes the ad?** Run the same Rust verifier that powers StemProof inside the import process. The library can hold the file, show the campaign mismatch and keep the three confirmed payouts in its audit record.

### Try the developer portal

Start [the bundled demo](#run-locally-without-internet) with `node demo.mjs` or `pnpm demo`. Choose **Developers** in the sidebar or open [the local portal](http://127.0.0.1:5173/#developers) on the default port.

1. In **Testnet replay**, keep **Master A** selected and choose **Northstar Winter**. Look for `CAMPAIGN_MISMATCH` under campaign rights and **Pass** under Stellar settlement. Choose **Save JSON** and inspect `context.transfers` in `license-report.json`.
2. Switch to **Master B**. The verdict changes to **Pass**. Compare the two reports. The audio digest stays the same while the transaction and edition identifiers change.
3. In **Local files**, load `stripped.wav`, `a.json`, `policy.json` and `validators.toml` from **Download test fixtures**. Expect **Unknown**. Attach `a.stpf` as the evidence backup to get **Pass**. Remove it to reproduce the missing-evidence case.

The portal checks local files on the device. For a real delivery, get the brief from the client and the policy and validator list from an independent trusted source. Keep the WAV, private evidence and reports together in restricted storage.

### Run a Node.js intake check

In a new project folder, save **Download SDK** (`verify.tgz`), `SHA256SUMS` and [`intake.mjs`](sdk/intake.mjs) from the portal. Download `a.wav`, `a.json`, `b.json`, `policy.json` and `validators.toml` into the same folder. Check the archive against a trusted copy of the checksum before installation.

~~~powershell
if ((Get-FileHash ./verify.tgz).Hash -ne ((Get-Content ./SHA256SUMS -Raw) -split '\s+')[0]) {
    throw 'SDK checksum mismatch'
}
npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz
node intake.mjs a.wav a.json policy.json validators.toml
node intake.mjs a.wav b.json policy.json validators.toml
~~~

The first command that runs `intake.mjs` passes. The second deliberately exits with code 1. Both write a `stemproof/review/1` report to stdout. For a listening copy, pass its matching `.stpf` as the fifth file. The [native CLI](#offline-rehearsal) follows the same exit convention.

| Exit | Result | Suggested action for an asset library |
| ---: | --- | --- |
| 0 | `pass` | Mark the asset eligible for the checked brief. Retain the exact inputs and report. |
| 1 | `fail` | Hold the asset. Show the failed findings so the producer can correct the delivery. |
| 2 | `unknown` | Request missing evidence or resolve a pending decision. |
| 3 | Execution error | Read stderr and check file access, arguments and limits before retrying. |

### Embed verification in Node or a browser

[`@stemproof/verify`](sdk/README.md) ships as a downloadable ES module with TypeScript declarations and the Rust WebAssembly engine embedded. The installed SDK has no runtime dependencies and needs no wallet, API key or network connection. Supply the exact file bytes as `Uint8Array` or Node `Buffer` values.

~~~ts
import { verify, type VerificationInput } from '@stemproof/verify'

export function inspectDelivery(files: VerificationInput) {
  const report = verify(files)
  return {
    eligible: report.overall === 'pass',
    issues: report.findings.filter(finding => finding.status !== 'pass'),
    report,
  }
}
~~~

The [input type](sdk/index.d.ts) requires `wav`, `brief`, `policy` and `validators`, plus `backup` for detached evidence. Verification runs synchronously and throws on invalid arguments or engine errors. Use the [browser adapter](sdk/browser.ts) in a module worker to keep the interface responsive. See [input limits](sdk/README.md#api), [evidence formats](sdk/README.md#evidence-and-reports) and [report types](sdk/report.d.ts).

Use `overall` for eligibility and `findings[].reason` for diagnostics. A single check can produce several findings, one per recording. Keep `context.masterDigest`, `editionDigest`, `txHash` and `policyHash` when indexing reports. Recheck the original inputs before relying on a report supplied by someone else.

### Receive payment and review events

A connected workspace can notify one trusted HTTPS receiver for the entire deployment. The offline demo emits no events. Use notifications to schedule work and verify the actual WAV against the brief before release.

| Event | Trigger | Suggested use |
| --- | --- | --- |
| `payment.confirmed` | First registration of a confirmed Testnet order | Reconcile the order ID, transaction hash, ledger and total stroops. |
| `review.commented` | A new comment or reply | Route feedback to the correct review and version. |
| `review.decided` | Approval or change request | Refresh the version’s review status before delivery. |

The [receiver example](sdk/receiver.mjs) authenticates the timestamp and original request bytes with HMAC-SHA256 before parsing JSON. Persist each `stemproof/event/1` event by unique `id` before returning a 2xx response. Delivery can repeat or arrive out of order. The [dispatcher](apps/workspace-service/src/webhooks.ts) retries failed deliveries up to eight total attempts. See [webhook setup and recovery](apps/workspace-service/README.md#webhooks) for configuration and exhausted deliveries.

## Architecture

### What Stellar contributes

A native XLM transfer can show that a wallet was paid. An editor also needs to know which recording the payment licensed, what edits the musician permitted, who may use the result and whether the delivered file is that exact edit.

StemProof puts the checks that must succeed together in **one Soroban invocation**. It keeps private audio and agreement text outside the ledger. The editor can recover the connection between them from the signed delivery and independently chosen verification inputs.

~~~mermaid
flowchart TD
    A["Musician signs a recording grant"] --> B["Studio builds an ordered purchase"]
    C["Producer authorizes checkout"] --> B
    B --> D["Soroban validates grants and order"]
    D --> E["Native XLM transfers and settlement event"]
    E --> F["Collector assembles archived ledger evidence"]
    B --> G["Studio checks originals and signs the edition"]
    F --> G
    G --> H["Listening WAV and private evidence"]
    H --> I["Offline Rust verifier in Chromium or CLI"]
    J["Client brief"] --> I
    K["Reviewer policy and validators"] --> I
    I --> L["Audio, signatures, scope, settlement and delivery findings"]
~~~

### How checkout works

1. **Grant.** The musician signs a recording fingerprint, payout terms, permitted edits, agreement commitment and validity window. A private offer additionally binds the buyer and salted terms commitment. Those private terms include the campaign, recipient and any locked arrangement.
2. **Authorization.** The [Stellar client](packages/stellar/src) builds and simulates the ordered checkout. The [contract](contracts/arrangement/src/lib.rs) requires payer authorization. [Validation](contracts/arrangement/src/validate.rs) checks slot order, unique sources, signatures, time windows, price floors and requested rights. A private offer requires its exact signed price and rights. The current contract accepts use code 1.
3. **Atomic payment.** The [settlement function](contracts/checkout/src/settle.rs) records a marker keyed by payer and order ID and invokes the native Stellar Asset Contract for each external recording. If a later transfer fails, prior transfers and the marker roll back together. The checkout returns the order digest and emits `Settled`. Reusing the same ID and digest returns `AlreadySettled`. A changed digest under that ID returns `OrderConflict`.
4. **Evidence.** RPC confirmation gives Studio an early status. The collector uses exnode to assemble the historical proof. The offline verifier uses Externalize Core to [authenticate the ledger](crates/verification/src/certificate.rs), then [checks inclusion and the invocation](crates/verification/src/settlement.rs) against the expected transaction, envelope, returned digest and ordered events. A valid Stellar proof for a different order fails here.
5. **Edition.** Studio verifies original fingerprints, renders the arrangement and signs the edition. The [multitrack verifier](crates/verification/src/multitrack.rs) streams the recipe over the supplied originals and compares both channels frame by frame. It checks the signed terms against the client brief and reports settlement separately.

This separation lets the reviewer identify the next action. A missing backup calls for the evidence. A wrong campaign calls for the correct license. A wrong cut calls for another export. Repeating a payment cannot repair altered audio.

### Where to read the code

| Component | Responsibility |
| --- | --- |
| [`sdk`](sdk) and [developer portal](apps/verifier/src/Developers.tsx) | Offline verification package, Node intake, browser adapter, webhook receiver and interactive examples |
| [`apps/studio`](apps/studio) and [`packages/ui`](packages/ui) | React and TypeScript marketplace, mixer, projects, publishing, checkout, client reviews and shared UI |
| [`apps/verifier`](apps/verifier) | Guided comparison, file and folder review, delivery specifications, JSON and PDF reporting |
| [`packages/stellar`](packages/stellar) | Wallet integration, Soroban bindings, transaction simulation, inspection and reconstruction |
| [`contracts/arrangement`](contracts/arrangement) and [`contracts/checkout`](contracts/checkout) | Rust multitrack and original three-part checkouts, shared transfer logic and rollback tests |
| [`crates/audio`](crates/audio) and [`crates/package`](crates/package) | PCM fingerprints, bounded integer rendering, recipes, signatures, WAV chunks and sidecar formats |
| [`crates/verification`](crates/verification), [`crates/wasm`](crates/wasm) and [`crates/cli`](crates/cli) | Shared verification rules, WebAssembly bindings and native command line |
| [`apps/workspace-service`](apps/workspace-service) | Catalog, protected originals, private offers, wallet sync, reviews, optional Supervisor and hosted receipts |
| [`apps/receipt-service`](apps/receipt-service) | Testnet receipt collection, archive assembly and isolated collector deployment |
| [`fixtures`](fixtures) and [`tests`](tests) | Signed examples, historical proofs, tampered files, cross-runtime checks and browser journeys |

## Trust assumptions

The standing grant covers the signed recording, allowed edits, price, asset, payout destination and validity window. Check the purchaser’s campaign and intended use separately. A musician’s signature alone cannot establish ownership, clear third-party samples or authorize a new campaign. Save the proof, audio, terms, dated trust files and client brief while [recovery data is available](docs/operations/collector.md).

A **Pass** means the supplied evidence supports this audio, purchase and intended use under the selected policy. A reviewer still has to decide whether to trust the inputs.

| Boundary | What the reviewer should know |
| --- | --- |
| Identity and rights | Ed25519 signatures identify signing keys. [Recognition](crates/verification/src/identity.rs) checks their relationship to the policy or wallet. Verify ownership, uncleared samples, legal authority and any additional client requirements separately. |
| Campaign | The client must confirm the brief independently. A label, filename or producer-supplied brief alone cannot establish the client’s intent. The use time is checked against the signed window. |
| Stellar | The [example policy](fixtures/trust/policy.json) pins the network, protocol, ledger range, checkout, asset and validator file. The [Testnet quorum](fixtures/trust/validators.toml) requires two of three SDF validators, all in one organization. Review the deployment and trust set after a reset. |
| Availability | Settlement is atomic. Collecting archive evidence and retrieving originals happen afterward and can be delayed or unavailable. Preserve a complete private delivery while you have access. |
| Privacy | Public transactions reveal addresses, amounts and commitments. Private agreement text and audio stay off chain. The workspace operator can read hosted negotiations and synced work. Keep private files, review links and wallet access protected. |
| Freshness | Offline review checks historical evidence. It cannot discover a later review decision or guarantee current service availability. Reconnect if a current decision is required. |

These are controlled technical rehearsals on Testnet. The examples use project-controlled accounts and fictional musician labels. See [operational trust boundaries](docs/operations/full-orbit-trust.md) and [audio provenance](fixtures/audio/README.md).

## Connected development and hosting

### Disposable local workspace

After the [build setup](#build-from-a-clean-clone), start Docker Desktop and install the [pinned exnode binary](docs/build/toolchain.md) at `$env:LOCALAPPDATA\StemProof\tools\bin\exnode.exe` or set `EXNODE_PATH` to its absolute path.

~~~powershell
pnpm dev
~~~

Open [Marketplace on localhost](http://localhost:5173/#marketplace). The [launcher](scripts/dev.mjs) starts a disposable PostgreSQL 17 catalog, temporary recording storage, the API and receipt service on port 8788, and Vite on 5173. It reuses an existing local catalog if one is running. Leave `WORKSPACE_API_ORIGIN` unset for local startup. Ctrl+C stops the services it started. Disposable listings and order history disappear. Testnet transactions persist independently.

### Hosted configuration

The [environment template](.env.example) lists configuration names. Keep secrets in the server environment. Never put a wallet secret in frontend variables. The following settings are for operating connected services only.

| Purpose | Configuration |
| --- | --- |
| API identity | `WORKSPACE_ORIGIN` is the exact frontend origin. `WORKSPACE_NETWORK`, `WORKSPACE_PROFILE` and `WORKSPACE_CHECKOUT` must match the [service configuration](apps/receipt-service/src/config.ts). The service checks its base profile separately from [Studio’s arrangement profiles](packages/stellar/src/deployment.ts). |
| Storage | `DATABASE_URL` with `sslmode=verify-full`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and optional `R2_JURISDICTION`. Keep the bucket private. |
| Routing and receipts | `WORKSPACE_API_ORIGIN` for the frontend proxy, `WORKSPACE_BIND` and `PORT` for the service, `EXNODE_PATH` for a custom collector path. |
| Review operations | `REVIEW_SIGNING_SEED` for service-signed decisions and optional `REPORT_OPERATORS` for moderation. Follow [key rotation and verification](docs/operations/full-orbit-trust.md#decision-signing-and-rotation). |
| Optional webhooks | Set `STEMPROOF_WEBHOOK_URL` and `STEMPROOF_WEBHOOK_SECRET` together on the server. Use a dedicated HTTPS endpoint and a high-entropy secret of at least 32 non-whitespace characters. Leave both unset to disable delivery. |
| Optional Supervisor | `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL=gpt-6-luna` on the server. Restart after changes. Checkout and verification work without them. |

See the [workspace service guide](apps/workspace-service/README.md), [Vercel and Heroku packaging](docs/operations/vercel-heroku.md) and [collector operations](docs/operations/collector.md) for deployment, storage, media processing and rollback.

## Tests and reproducibility

[Latest verified submission candidates](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml?query=branch%3Amain+is%3Asuccess) · Open the newest successful main run. Read its job summary or download `stemproof-quality-<commit>` from Artifacts. Confirm the SHA in `report.json` matches the run. Runs predating this check have no quality artifact.

To reproduce the report, use the [Windows build tools](docs/build/toolchain.md), install the locked dependencies from [How to run](#how-to-run) and install Chromium with `pnpm exec playwright install chromium`. In a PowerShell session without live credentials, run

~~~powershell
pnpm quality
~~~

Open `dist/quality/report.md`. For example, find **campaign** in the adversarial table, then compare its expected finding with the CLI, WASM and SDK results in `verification-matrix.json`. The same directory contains `contract-invariants.json`, `build-manifest.json`, `coverage/coverage-summary.json` and the machine-readable `report.json`. These checks replay historical purchases and use local contract tests. Live Testnet, Docker workspace and collector rehearsals are separate.

Required checks must pass. Local changes are listed in the report and CI requires a clean checkout. Lint warnings are counted separately from errors. [Security checks](SECURITY.md) block deployment for unresolved findings. Only transient advisory failures may produce a warning after two retries. Release sign-off requires a complete, successful audit.

**Clean-clone rehearsal, 21 December 2026** · On Windows x64 at [`20c9b6d`](https://github.com/zaikaman/StemProof/commit/20c9b6d830d8982db8938c57e2d6ace3c9ca1600), 101 Cargo tests, 270 Vitest tests and 73 Playwright tests passed. The workspace suite also verified a 60 MiB downloaded review offline in Chromium and the CLI. The isolated collector passed startup and restart with network access disabled. These checks replayed existing payments. They did not submit a new checkout.

The [verification workflow](.github/workflows/verify.yml) builds Windows release artifacts, builds the web test product on Linux, checks Rust and TypeScript, and exercises browser, workspace and collector paths. The [build script](scripts/build.ps1) also checks fixture hashes, policy assembly, archived purchases and the [offline distribution](scripts/check-dist.ps1).

Run from a clean shell without live Stellar credentials or verification overrides. These commands use the locked dependencies from [How to run](#how-to-run).

~~~powershell
pnpm exec playwright install chromium
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets -- -D warnings
pnpm typecheck
pnpm test
~~~

`pnpm test` runs Cargo, Vitest, a product build and Chromium. For focused checks, use `pnpm test:cargo`, `pnpm test:signing`, `pnpm test:service`, `pnpm test:replay` or `pnpm test:browser`. The separate `test:testnet` path is operator-only and is excluded from the deterministic suite.

| Invariant | Test to inspect |
| --- | --- |
| A failed transfer cannot leave a partial payout or a settled marker | [Contract atomicity](contracts/checkout/src/test_atomicity.rs) and [restored order markers](contracts/checkout/src/test_storage.rs) |
| A private grant cannot silently change buyer, terms or price | [Contract validation](contracts/arrangement/src/multitrack.rs) and [permission service](tests/service/permissions.test.ts) |
| Native and browser checks agree on valid, damaged and incomplete evidence | [Parity tests](tests/parity) and [arrangement replay](scripts/fixtures/replay-arrangement.mjs) |
| A reviewer can switch briefs on a disconnected machine | [Campaign downloads and review](tests/e2e/campaign.spec.ts) and [network guard](tests/e2e/offline.ts) |
| Original downloads, recovery and edition selection respect the purchase | [Protected originals](tests/e2e/protected-originals.spec.ts), [mix continuity](tests/e2e/mix-continuity.spec.ts) and [commercial editions](tests/e2e/editions.spec.ts) |

After `pnpm build`, run [`node scripts/check-sdk.mjs`](scripts/check-sdk.mjs) to install the packed SDK in a temporary project, typecheck the browser adapter and compare Node reports with the native CLI. The build stages the downloads in `dist/product/studio/integrations`. See the [portal test](tests/e2e/developers.spec.ts) and [webhook rollback and retry test](apps/workspace-service/test/webhooks.test.mjs).

For the additional integration checks, build first and run Docker with Linux containers. The workspace suite starts disposable PostgreSQL and object storage. The collector smoke test starts and restarts its container with network access disabled.

~~~powershell
pnpm build
./apps/workspace-service/test.ps1 -Suite core
./scripts/smoke-collector.ps1
~~~

## License and credits

StemProof’s software is available under the [MIT License](LICENSE). Third-party components retain their respective licenses. Music licenses for individual recordings are separate from the software license.

The demo audio comes from [StemProof’s deterministic synthesis](fixtures/audio/README.md). The Stellar proof path uses pinned versions of Externalize Labs’ Core and exnode. [Third-party notices](THIRD_PARTY_NOTICES.md) cover the upstream replay material, fonts and dependency inventory. The example grants cover the demo recordings for the stated uses. Check the signed terms before using any recording in another project.

[Play the comparison](https://stemproof.vercel.app/#listen) · [Inspect the transactions](docs/release/transactions.md) · [Build locally](#how-to-run)
