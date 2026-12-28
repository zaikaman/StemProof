# StemProof

**Two identical mixes. Two valid payments. Which WAV can you send to the client?**

StemProof is a music licensing marketplace, multitrack studio and offline WAV verifier on Stellar. Producers license individual stems and pay every musician in one atomic Soroban transaction. Editors verify the delivered WAV offline against the client's brief. Audio, signatures, campaign scope and Stellar settlement are checked separately, so editors can explain *why* a file failed and export the evidence a client needs.

[Play both masters](https://stemproof.vercel.app/#listen) · [Watch the demo video](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Run locally](#how-to-run) · [Open Studio](https://stemproof.vercel.app/#studio) · [Verify a WAV](https://stemproof.vercel.app/#verify) · [Try proof vectors](https://stemproof.vercel.app/#developers)

[![Two vinyl masters and a shared 15-second waveform in StemProof.](docs/demo/northstar-listen.png)](https://stemproof.vercel.app/#listen)

[![Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml?query=branch%3Amain+is%3Asuccess) · **[Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) · Stellar Testnet only · [No-wallet demo](#how-to-run) · [Live Testnet check](#engineering-evidence)**

*Measured CI baseline below covers `21303ac` (Dec 28, 2026); Phase 12 audit notes cover `d21b65a` (Dec 27, 2026); live read-only checks ran Dec 28, 2026.*

[Rubric index](#full-orbit-rubric-index) · [2026 features](#stellar-2026-features) · [Testnet evidence](#stellar-testnet-evidence) · [Engineering evidence](#engineering-evidence) · [Threat model](docs/threats.md) · [Guides](docs/guides/campaign-workflow.md)

## Full Orbit rubric index

| Criterion | Points | Direct evidence |
| --- | ---: | --- |
| Working product (tie-breaker) | 30 | [`pnpm demo`](#how-to-run) · [`pnpm verify:testnet`](#engineering-evidence) · [Spring trace](docs/release/spring-trace.md) · [Recovery audit](docs/release/checklist.md#interrupted-order-on-stellar-testnet) |
| Innovation | 25 | [Spring vs Winter brief flip](#see-the-difference) · [9 Stellar 2026 features](#stellar-2026-features) · [8 wallet-free vectors](#eight-wallet-free-test-vectors) · [ZK compliance](docs/acceptance/zk-compliance.md) |
| Market fit | 25 | [Commercial editions guide](docs/guides/commercial-editions.md) · [Campaign workflow guide](docs/guides/campaign-workflow.md) · [Offline rehearsal](docs/guides/offline-rehearsal.md) · [SDK guide](docs/guides/developer-platform.md) |
| Code quality | 20 | [STRIDE threat model](docs/threats.md) · [Architecture](#architecture) · [Test & mutation results](#engineering-evidence) · [Testing report](docs/release/testing.md) · [Trust boundaries](docs/operations/full-orbit-trust.md) |

## See the difference

Northstar's editor has two 15-second masters. Both sound identical. Both Stellar receipts prove all three musicians were paid.

1. **Listen.** Switch between Master A and Master B mid-song; samples are identical. Open **View receipt** to inspect all three payouts.
2. **Compare.** Choose **Check both licenses**. With Northstar Spring selected, only Master A passes.
3. **Change one input.** Select **Try another campaign -> Northstar Winter**. Now only Master B passes. Export the matching PDF or JSON report.
4. **Test audio independently.** Choose **Change one sample in Master B**. Audio fails while payment remains valid. Restore and re-verify.

| Independent brief | Master A | Master B | Stellar settlement |
| --- | --- | --- | --- |
| [Spring brief](fixtures/briefs/a.json) | Pass | Fail · `CAMPAIGN_MISMATCH` | Both pass |
| [Winter brief](fixtures/briefs/b.json) | Fail · `CAMPAIGN_MISMATCH` | Pass | Both pass |

**Why this matters.** Explorers prove who got paid. Waveform diffs prove two mixes sound alike. Neither tells the editor which campaign a musician's signed terms cover. StemProof joins the signed grant, terms commitment, certified Soroban execution and signed edit recipe, checking reconstructed 48 kHz stereo PCM against an independently supplied brief. Recipient, use and use time match in both briefs; only the campaign ID flips the verdict. Audio and agreements stay off chain.

| Role | Decision answered | Output |
| --- | --- | --- |
| Musician | Can buyers cut a shorter ad? | Signed standing grant and buyer-specific private counteroffers |
| Producer | Can I repeat stems and duck under VO? | Multitrack mix, grant checks, atomic checkout, gated originals |
| Client | Which version did I approve? | Zero-account review link, timestamped comments, signed receipt |
| Editor | Which WAV belongs in Winter? | Offline per-file verdicts and JSON/PDF delivery reports |
| Developer | Should this asset enter the queue? | Offline WASM SDK (`@stemproof/verify`) and HMAC webhooks |

Shared stereo PCM digest (A and B): `26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89`. Distinct edition digests: `4215e8e11de76691e03fda2fc230d5344e4e658af0f906c69ffd10cbb241989f` (A) and `65cd58eaf9b94400b275276d2b750cf590699982502e9ef67cf28e2d019d95e3` (B).

## How to run

### Run locally without internet

Requires **Node.js 24**, **pnpm 10.22.0** and desktop **Chromium**. The packaged demo needs **no dependency install, environment variables, wallet, account or database**. Clone online, then disconnect.

```sh
git clone --depth 1 https://github.com/zaikaman/StemProof.git
cd StemProof
pnpm demo
```

Open `http://127.0.0.1:5173/#listen` (`node demo.mjs` works without pnpm; Ctrl+C stops it). Checks bundled hashes and serves 83 audition previews.

- **Terminal-only check:** `pnpm demo -Check -Port 5307` (exits 0; verifies 142 local files, 83 previews and restricted routes).
- **Browser check:** `pnpm exec playwright install chromium` once, then `pnpm demo -BrowserCheck -Port 5307`.
- **Source rebuild (Windows x64) & connected `pnpm dev`:** see [Build and verify locally](docs/guides/local-build-and-hosting.md).

### Open the hosted demo (disconnected verification)

1. Open [stemproof.vercel.app/#listen](https://stemproof.vercel.app/#listen) in Chromium (no account or wallet).
2. **Switch campaign -> Northstar Spring -> Review offline**: save both private WAVs, Spring brief, `review-kit.spteam` and the offline verifier HTML.
3. Close, select **Northstar Winter -> Review offline**, save only the Winter brief.
4. Disconnect. Open the saved HTML in Chromium, drop both WAVs, Spring brief and `review-kit.spteam`, then drop **only** the Winter brief to watch verdicts flip. (Real client handoffs require independently obtained `brief.json`, `policy.json` and `validators.toml`.)

### CLI delivery matrix (after source build)

Verify A and B against Spring and Winter (expected exit codes **`0, 1, 1, 0`**; full 7-file matrix and multitrack exact-cut rehearsal in [Offline rehearsal](docs/guides/offline-rehearsal.md)):

```powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/b.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/b.json @trust --json
```

Exit codes: `0` pass, `1` fail/malformed, `2` unknown/incomplete, `3` usage/I/O error.

## Stellar 2026 features

| Capability | Status | Design and boundary |
| --- | --- | --- |
| [ZK campaign compliance](docs/acceptance/zk-compliance.md) | Unified v4 | Groth16, BN254, Poseidon (CAP-74/75). Proves fee floor, edit flags and window against a pre-payment brief commitment; redacted export drops fee, floor, client name and agreement. Single-payment; single-operator setup (no ceremony). |
| [Confidential payouts](docs/acceptance/zk-confidential.md) | Local/experimental | ERC-7984, Noir, UltraHonk (mode 1 in unified v4; pilot `CCXCWO...`). Scoped view key reveals amount to authorized reviewers; wallets remain public. Single recording; un-audited beta verifier `0.2.0-beta.1`. |
| [Hybrid PQ signatures](docs/acceptance/cap87-pq.md) | Unified v4 | Ed25519 + ML-DSA-44 (CAP-87). Musicians bind a local PQ key and co-sign grants (inline on v4; registry pilot `CC7FIA...`). Verifier checks hybrid editions separately. |
| [Multi-asset & muxed routing](docs/acceptance/usdc-cap84.md) | Unified v4 | XLM or USDC checkout (CAP-84) up to 16 licenses per currency. Stellar W-addresses route shared treasuries by ID. Earlier pilot `CD4T5L...` predated SEP-53. |
| [Passkey smart accounts](docs/acceptance/cap71-smart-account.md) | Pilot contract | CAP-0071. Campaign budget, per-order cap, expiry, allowlisted checkout and revocation. Hardened `CCPJT6...` targets v4; older accounts (`CDEJU4...`) cannot upgrade in place. |
| [Supervisor delegated pay](docs/acceptance/x402-agent-pay.md) | Pilot contract | x402 / MPP. Checks delegate authority and signed rights, escalates exceptions to humans, quarantines inconsistent receipts. Rehearsed on `CDEJU4...` and hardened `CCPJT6...`. |
| [CLAP audio matching](apps/workspace-service/README.md#supervisor) | Local/experimental | Browser worker compares 512-value embeddings (mono 48 kHz; 2,408 ms cold, 1,353 ms warm on loopback). Reference audio stays on device; metadata search works without the model. |
| [Crash-safe checkout](docs/release/checklist.md#interrupted-order-on-stellar-testnet) | Unified v4 | Saves tx hash before broadcast. Restart recovers order, serves gated originals and verifies WAV without paying twice. Verified live on Dec 27 (`2fe04b47...`). |
| [Governed upgrades](docs/operations/fleet-upgrades.md) | Pilot contract | CAP-85/86. Preserves orders, PQ keys and ZK vkeys across migration. Governance enabled on v4; migration ran on isolated fleet `CDBPXT...`; rollback ran locally only. |

**Network:** Stellar Testnet only. Test assets have no cash value. Packaged two-master demo replays public XLM purchases from Dec 18, 2026.

### Eight wallet-free test vectors

Open [Developers](https://stemproof.vercel.app/#developers) (or `http://127.0.0.1:5173/#developers`) -> **Version 4 test vectors** (each runs the Rust WASM verifier locally):

| Vector | Expected | Establishes |
| --- | --- | --- |
| Hybrid grant | Pass · `PQ_MATCH` | Ed25519 + ML-DSA-44 sigs and wallet binding (local example; issues no license) |
| USDC treasury | Pass · `ASSET_MATCH`, `MUXED_PAYEE_MATCH` | Asset and full routing IDs (70001-70003) at ledger 6447218 |
| Delegated purchase | Pass · `DELEGATION_VALID` | Historical [ledger 6452728](https://horizon-testnet.stellar.org/transactions/c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7) delegate (not current authority) |
| No view key | Unknown · `VIEW_KEY_MISSING` | Amount remains undisclosed |
| Matching key | Pass · `CONFIDENTIAL_MATCH` | Opening matches this payment |
| Wrong key | Fail · `CONFIDENTIAL_MISMATCH` | Another opening fails, even for the same amount |
| Matching brief | Pass · `ZK_PROOF_MATCH` | Redacted Groth16 proof matches original brief commitment |
| Wrong brief | Fail · `ZK_INPUT_MISMATCH` | Different commitment rejected |

![Developers panel returning Pass and ZK_PROOF_MATCH for the original brief commitment.](docs/demo/private-brief.png)

### Five-command compliance & confidential CLI check

After [building locally](docs/guides/local-build-and-hosting.md), run offline (expected exit codes **`0, 1, 2, 0, 1`**; only the matching opening reveals `70,000,000` stroops / 7 test XLM):

```powershell
$proof = 'fixtures/compliance/studio.stpf'
./dist/stemproof.exe verify-compliance $proof --brief fixtures/compliance/studio.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-compliance $proof --brief fixtures/compliance/brief.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
$receipt = 'fixtures/confidential/zk-studio.conf'
./dist/stemproof.exe verify-confidential $receipt --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/zk-studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
```

## Stellar Testnet evidence

All records are **Stellar Testnet** (Dec 2026; UTC ledger dates may precede UTC+7 rehearsal dates). Historical replays rely on archived proofs; Testnet resets can expire explorer history.

### Protocol 30 contracts

| Contract | Status / profile | Contract ID |
| --- | --- | --- |
| Studio · unified v4 | Active (`testnet-p30-20261227-v4`, ledger 6468392, WASM `88c94ea2...60449`, [deploy](https://horizon-testnet.stellar.org/transactions/164910b728cd5d3fe40b4da90928134cbb72c3649f60c5f887a2ba6d5740b1f6)) | `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ` |
| Smart account (hardened) | Dec 27 checkout-only delegate account (targets v4) | `CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD` |
| Standing & private offers | Archived (`testnet-p30-20261221-v3-2`, ledger 6360655) | `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7` |
| Multitrack | Archived (`testnet-p30-20261219-v3-1`, ledger 6334216) | `CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF` |
| Guided pair / 3-slot | Archived (`testnet-p30-20261218-v2-1`, ledger 6301544, native SAC `CDLZFC3S...CYSC`) | `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` |
| Hybrid PQ pilot | Earlier pilot (`testnet-p30-20261226-v4-pq`, ledger 6440619) | `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` |
| USDC + muxed pilot | Earlier pre-SEP-53 pilot (`testnet-p30-20261226-v4-assets`, ledger 6447196) | `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` |
| Passkey / Supervisor pilot | Earlier pilot (`testnet-p30-20261226-v4-sa`, ledger 6448900) | `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V` |
| Confidential pilot | Earlier pilot (`testnet-p30-20261227-zk-confidential`, ledger 6456311) | `CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK` |
| ZK compliance pilot | Earlier pilot (`testnet-p30-20261227-compliance`, ledger 6457868) | `CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK` |
| Fleet upgrade pilot | Isolated historical fleet (upgraded at ledger 6464265) | `CDBPXTZ4PSMPJ5RTN4B4EDABXF4DTS2DHPX5WPZ3IVQARLSBUAIS77LH` |

Sources of truth: [v4 deployment](fixtures/trust/v4-deployment.json), [base deployment](fixtures/trust/deployment.json), [private deployment](fixtures/trust/private-deployment.json), [deployment registry](packages/stellar/src/deployment.ts).

### Follow one checkout to three musicians

![Master A receipt on Stellar Testnet showing matched transfers of 2, 3 and 4 test XLM.](docs/demo/spring-receipt.png)

Spring full hash (ledger 6301558, fee 171,779 stroops): `dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761`. Winter full hash (ledger 6301576, fee 171,931 stroops): `699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee`. [Trace Spring in code](docs/release/spring-trace.md).

| Recording | Testnet payout wallet | Test XLM | Stroops |
| --- | --- | ---: | ---: |
| Drums | `GABFKLUOACNTKUVP5QKQD6IU6FZRQCYBUQNEMBMKFPUJVCY2PYA22H3A` | 2 | 20,000,000 |
| Bass | `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 3 | 30,000,000 |
| Keys | `GD2S77FK4PCSCHRAYFZ5GA7DMF3LZ37CEM34TYKHKVYMJNECUQYRDQCY` | 4 | 40,000,000 |

### Purchases, rehearsals and pilots (Dec 18-27, 2026)

| Run | Ledger | Transaction | Payouts · fee (stroops) · notes |
| --- | ---: | --- | --- |
| Spring (replay) | 6301558 | [`dee93ffa...2761`](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | 2+3+4 XLM · 171,779 · Master A ([order](fixtures/receipts/a/order.json), [proof](fixtures/receipts/a/proof.json)) |
| Winter (replay) | 6301576 | [`699aa323...72ee`](https://stellar.expert/explorer/testnet/tx/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | 2+3+4 XLM · 171,931 · Master B, same PCM ([order](fixtures/receipts/b/order.json), [proof](fixtures/receipts/b/proof.json)) |
| Self-owned drums | 6311881 | [`25cee317...8627`](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) | 0+3+4 XLM · 177,676 · no self-transfer |
| Multitrack (replay) | 6334243 | [`6963f42b...e50b`](https://stellar.expert/explorer/testnet/tx/6963f42b9b575c0134a7303c31b349ddc5222765d41efd47899e85cd173ee50b) | 4x2 XLM · 5 clips, 4 licenses, 3 wallets |
| Private counteroffer | 6360708 | [`87049127...8c37`](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) | 2+2+7 XLM · 230,197 · Golden Chords recut |
| Pilot hybrid PQ | 6441039 | [`d00a65a4...99d6`](https://horizon-testnet.stellar.org/transactions/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6/operations) | 2+2 XLM · 76,338 · registered + inline keys |
| Pilot USDC + muxed | 6447218 | [`9e96296c...c028`](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | 3x10,000 units (`CBIELTK6...DAMA`) · 146,192 · mux IDs 70001-70003 |
| Pilot passkey | 6448917 | [`c8051778...766c`](https://horizon-testnet.stellar.org/transactions/c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c/operations) | 10 XLM · 63,616 (Horizon charged) · delegated spend on `CDEJU4...` |
| Pilot Supervisor | 6452995 | [`7710705d...8358`](https://horizon-testnet.stellar.org/transactions/7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358/operations) | 3x2 XLM · 77,352 · x402 checkout on `CDEJU4...` |
| Pilot confidential | 6457438 | [`34e6cfb0...6369`](https://horizon-testnet.stellar.org/transactions/34e6cfb037801096010da35a8f5dbd5b0e0bfa14f0e6c57fb875dd418fdb6369/operations) | Encrypted ERC-7984 · 135,460 · opening private |
| Pilot ZK compliance | 6458143 | [`0be318a8...8674`](https://horizon-testnet.stellar.org/transactions/0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674/operations) | Single-operator Groth16 · 151,280 · redacted proof |
| Pilot fleet upgrade | 6464265 | [`fb220798...d52b`](https://horizon-testnet.stellar.org/transactions/fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b/operations) | Isolated fleet upgrade 4->5 · 14,163 · rollback local only |
| Phase 11 recovery | 6469604 | [`02d9a403...0447`](https://horizon-testnet.stellar.org/transactions/02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447) | 1+2+3 XLM · `1708049` + local Phase 11 edits |
| Phase 12 v4 recovery | 6470076 | [`2fe04b47...ddf6`](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) | 1+2+3 XLM · 54,699 · 221,757 B proof; unauth 403, buyer 200 |
| Phase 12 3-slot | 6471170 | [`ff660c6e...75f3`](https://horizon-testnet.stellar.org/transactions/ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3/operations) | 2+3+4 XLM · 7,740,378 · 189,945 B proof; CLI == WASM |
| Hardened delegate | 6473284 | [`7700eb4c...6a03`](https://stellar.expert/explorer/testnet/tx/7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03) | 1 XLM on v4 · 64,288 · direct transfer & bad origin refused |

**Fee spread note.** Both `6470076` and `6471170` paid the 100-stroop base inclusion fee (no surge pricing). The ~141.5x spread came from inline Soroban restoration of archived `CC67EHHX...` and its 13,287-byte WASM (7,704,527 stroops rent, 99.54%) vs 26,549 stroops rent on live v4. An earlier order ([`1fb6bd92...4a11`](https://horizon-testnet.stellar.org/transactions/1fb6bd926d27d9093b2a5946cb5c47ec186c66076ef9328baf7d1ac6d1374a11), ledger 6469963) settled before its browser run timed out. Full transaction log: [docs/release/transactions.md](docs/release/transactions.md).

## Architecture

```text
Musician grant ----+
                   v
Producer -----> Soroban checkout (atomic XLM/USDC + Settled event)
                   |                              |
                   v                              v
    exnode archived proof              Studio verifies originals & signs edition
                   |                              |
                   +--------------+---------------+
                                  v
Client brief (independent) -> Offline Rust verifier (CLI / WASM / SDK)
Policy & validators --------> Audio | Signatures | Scope | Settlement | Delivery
```

1. **Grant & auth:** Signed digest, payout, edit flags, agreement commitment and UTC window (private offers add buyer + salted terms). Contract enforces payer auth, slot order, unique sources, signatures, windows, price floors and rights (`useCode: 1`).
2. **Atomic settlement:** [`contracts/checkout/src/settle.rs`](contracts/checkout/src/settle.rs) records a marker keyed by payer + order ID and calls SAC per external stem. Any failure rolls back transfers and marker. Replay returns `AlreadySettled`; changed digest returns `OrderConflict`.
3. **Offline verification:** `exnode` assembles archived ledger proof. Externalize Core authenticates ledger, inclusion, envelope, return digest and ordered events; the renderer checks both stereo PCM channels frame by frame against the WAV and brief.

| Path | Responsibility |
| --- | --- |
| `contracts/checkout`, `contracts/arrangement`, `contracts/smart-account` | Atomic 3-slot & 1-16 slot Soroban checkouts, CAP-0071 passkey account, rollback tests |
| `crates/audio`, `crates/package` | PCM digests, integer renderer, recipes, signatures, WAV chunks, `.stpf`, PQ tables |
| `crates/verification`, `crates/wasm`, `crates/cli` | Shared verifier, 53 WASM exports, native `stemproof` CLI |
| `circuits/private-terms` | Circom/Poseidon compliance circuit (Groth16, BN254) |
| `packages/stellar`, `packages/ui` | Wallet/smart-account client, bindings, deployment registry, shared UI |
| `apps/studio`, `apps/verifier` | Marketplace, mixer, publishing, reviews, comparison, Developers |
| `apps/workspace-service`, `apps/receipt-service` | Catalog, gated originals, offers, sync, webhooks, `exnode` collector |
| `sdk`, `fixtures`, `tests` | `@stemproof/verify`, `intake.mjs`, signed fixtures, parity & E2E suites |
| `docs/threats.md`, `docs/guides/*` | STRIDE threat model; [campaign](docs/guides/campaign-workflow.md), [editions](docs/guides/commercial-editions.md), [developers](docs/guides/developer-platform.md), [build/hosting](docs/guides/local-build-and-hosting.md), [offline](docs/guides/offline-rehearsal.md) |

## Engineering evidence

### Measured CI results (`21303ac` · Dec 28, 2026)

From [Verify StemProof run `52203153761`](https://github.com/zaikaman/StemProof/actions/runs/52203153761) (49/49 jobs; [Deploy `52204405045`](https://github.com/zaikaman/StemProof/actions/runs/52204405045)). Controlled inputs; not an independent audit or mainnet guarantee.

| Check | Result |
| --- | --- |
| Contract invariants | 12/12 passed across both compiled arrangement variants |
| Test suites | 208 Rust · 873 Vitest · 93 Chromium E2E (0 skipped/flaky) · 53 WASM exports |
| Parity | 59/59 adversarial cases identical across CLI, WASM and SDK |
| Offline benchmark | 0 HTTP(S)/WS attempts; 517 ms cold, 185-447 ms warm (5 runs) |
| Reproducibility | Two Windows builds (opposite Git EOL settings) matched 9 artifacts + both lockfiles |
| Static & security | Typechecks passed; 0 lint errors/warnings (703 files); dep & secret scans passed |
| Coverage | Rust lines 97.88% · TS lines 93.82%, branches 85.68%, funcs 95.23%, stmts 92.74% |
| Mutation | CI (`21303ac`): Contracts 315/324 · Rust 93.54% (`settlement.rs` 42/50) · TS 1,073/1,079. Local post-fix (uncommitted): Contracts 318/318 killable (5 excluded, 53 unviable) · Rust 522/522 killable (3 excluded, 44 unviable; `settlement.rs` 50/50) · TS 1,079/1,079 raw |
| 16-grant size est. | Local Soroban host sim: 62,620 B (registered keys), 83,612 B (inline keys) |

*Historical Phase 12 baseline (`d21b65a` · Dec 27, 2026, run `52119791953`):* 204 Rust, 873 Vitest, 93 Chromium, `settlement.rs` 53/61, plus UI review of 45 states across 320-1440 px in both themes (no physical screen reader). See [docs/release/testing.md](docs/release/testing.md) and [docs/release/checklist.md](docs/release/checklist.md).

### Live read-only checks (Dec 28, 2026)

`pnpm verify:testnet` (zero-key, Node 24 built-in `fetch`, excluded from offline `pnpm test`) passed **17/17**: unified v4 contract WASM hash on Soroban RPC, all 13 recorded Testnet transactions and payouts on Horizon, [Heroku `/ready`](https://stemproof-backend-aeb5366dd044.herokuapp.com/ready) (HTTP 200), [`/api/v2/capabilities`](https://stemproof.vercel.app/api/v2/capabilities) (HTTP 200, matches `deployment.json`) and [`/api/v3/capabilities`](https://stemproof.vercel.app/api/v3/capabilities) (HTTP 200, matches `v4-deployment.json`).

```powershell
pnpm verify:testnet        # live read-only Testnet + production check (zero keys)
pnpm quality               # offline quality report under dist/quality/
```

See [docs/guides/local-build-and-hosting.md](docs/guides/local-build-and-hosting.md) for `cargo fmt`, `clippy`, `pnpm typecheck`, `pnpm test`, SDK check and Docker suites, and [CONTRIBUTING.md](CONTRIBUTING.md) for clean-clone release checks.

## Trust assumptions

A **Pass** means supplied evidence supports this audio, purchase and intended use under the selected policy. It does **not** prove copyright ownership, clear third-party samples or guarantee distributor acceptance. Full table: [STRIDE threat model](docs/threats.md) and [trust boundaries](docs/operations/full-orbit-trust.md).

- **Identity & brief:** Ed25519/ML-DSA-44 verify signing keys, not legal ownership. `brief.json` and `delivery-brief.json` are unsigned; confirm independently.
- **Quorum & availability:** Example `validators.toml` uses 2-of-3 SDF Testnet validators in one org. Settlement is atomic; archive collection and original downloads run afterward and can fail or expire.
- **Privacy & freshness:** Public txs expose addresses, amounts and commitments; audio/agreements stay off chain. Workspace operator can read hosted negotiations, reviews and synced state. Review links grant access to any holder. Offline review cannot see later decisions or revocations.
- **Experimental limits:** Groth16 compliance used a single-operator setup (no ceremony). Confidential ERC-7984/UltraHonk pilot covers 1 recording with public wallets and beta verifier `0.2.0-beta.1`. Fleet rollback ran locally only. Controlled Testnet accounts and synthetic audio; no mainnet spend or real adoption metrics.

**Connected-hosting env vars (no secrets in frontend; template [`.env.example`](.env.example)):** `WORKSPACE_ORIGIN`, `WORKSPACE_NETWORK`, `WORKSPACE_PROFILE`, `WORKSPACE_CHECKOUT`, `DATABASE_URL` (`sslmode=verify-full`), `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_JURISDICTION`, `WORKSPACE_API_ORIGIN`, `WORKSPACE_BIND`, `PORT`, `EXNODE_PATH`, `REVIEW_SIGNING_SEED`, `REPORT_OPERATORS`, `STEMPROOF_WEBHOOK_URL`, `STEMPROOF_WEBHOOK_SECRET` (32+ chars), `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL=gpt-6-luna`.

**License & credits:** Software under [MIT](LICENSE). Third-party notices in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`demo/notices.zip`](demo/notices.zip). Music licenses are separate from software. Demo audio is original deterministic synthesis ([provenance](fixtures/audio/README.md)). Stellar proof verification uses pinned Externalize Labs Core and `exnode`.
