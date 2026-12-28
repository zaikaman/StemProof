# StemProof

**Two identical mixes. Two valid payments. Which WAV can you send to the client?**

StemProof is a music licensing marketplace, multitrack studio and offline WAV verifier on Stellar. Producers license individual stems and pay every musician in one atomic Soroban transaction. Editors verify the delivered WAV offline against the client's brief. Audio, signatures, campaign scope and Stellar settlement are checked separately, so editors can explain *why* a file failed and export the evidence a client needs.

[Play both masters](https://stemproof.vercel.app/#listen) · [Demo video](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Studio](https://stemproof.vercel.app/#studio) · [Verify](https://stemproof.vercel.app/#verify) · [Proof vectors](https://stemproof.vercel.app/#developers) · [Full README](https://github.com/zaikaman/StemProof)

![Two vinyl masters and a shared 15-second waveform in StemProof.](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/northstar-listen.png)

[![Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml?query=branch%3Amain+is%3Asuccess) · **[Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) · Stellar Testnet only · [No-wallet demo](#how-to-run) · [Threat model](https://github.com/zaikaman/StemProof/blob/main/docs/threats.md)**

## The Problem & Innovation

Northstar's editor has two 15-second masters. Both sound identical. Both Stellar receipts prove all three musicians were paid.

1. **Listen.** Switch between Master A and Master B mid-song; samples are identical. Open **View receipt** to inspect all three payouts.
2. **Compare.** Click **Check both licenses**. With Northstar Spring selected, only Master A passes.
3. **Flip the brief.** Select **Try another campaign -> Northstar Winter**. Now only Master B passes. Export the matching PDF or JSON report.
4. **Test audio independently.** Click **Change one sample in Master B**. Audio fails while the payment remains valid. Restore and re-verify.

| Independent brief | Master A | Master B | Stellar settlement |
| --- | --- | --- | --- |
| [Spring brief](https://github.com/zaikaman/StemProof/blob/main/fixtures/briefs/a.json) | Pass | Fail · `CAMPAIGN_MISMATCH` | Both pass |
| [Winter brief](https://github.com/zaikaman/StemProof/blob/main/fixtures/briefs/b.json) | Fail · `CAMPAIGN_MISMATCH` | Pass | Both pass |

**What existing Stellar tools leave unsolved.** Explorers prove who got paid. Waveform diffs prove two mixes sound alike. Neither proves which campaign a musician's signed terms cover. StemProof binds the musician's signed grant, the purchase's terms commitment, certified Soroban execution and the producer's signed edit recipe, checking reconstructed PCM against an independently supplied brief. Recipient, use and use time match in both briefs; only the campaign ID flips the verdict. Renaming files or labels cannot bypass it. Audio and agreements stay off chain.

The comparison replays two **historical Stellar Testnet** purchases from Dec 18, 2026 (UTC+7; Dec 17 UTC at 18:17:24 Spring, 18:18:54 Winter) using project wallets and [synthetic audio](https://github.com/zaikaman/StemProof/blob/main/fixtures/audio/README.md). Test XLM has no cash value. Playing the demo sends no transaction. The 3-slot checkout settles all transfers atomically (any failure rolls back transfers and order marker). Swapping Winter's proof onto Spring's order yields `WRONG_ORDER` even though payees and amounts match.

| Role | Decision answered | Output |
| --- | --- | --- |
| Musician | Can buyers cut a shorter ad? | Signed standing grant + private counteroffers |
| Producer | Can I repeat stems & duck under VO? | Multitrack mix, grant checks, atomic checkout, gated originals |
| Client | Which version did I approve? | Zero-account review link, timestamped comments, signed receipt |
| Editor | Which WAV belongs in Winter? | Offline per-file verdicts + JSON/PDF reports |
| Developer | Should this asset enter the queue? | Offline WASM SDK (`@stemproof/verify`) + HMAC webhooks |

**Release scope.** Testnet only; packaged demo replays Dec 18 purchases; Dec 27 live runs used isolated services/project wallets. CI: `21303ac` (Dec 28); Phase 12 audit: `d21b65a` (Dec 27); `pnpm verify:testnet`: Dec 28. No customer files or adoption claims.

## How to Run

### Zero-Install Offline Demo (No Wallet, Env Vars or Database)

Requires **Node.js 24**, **pnpm 10.22.0** and desktop **Chromium**. Clone online, then disconnect.

```sh
git clone --depth 1 https://github.com/zaikaman/StemProof.git
cd StemProof
pnpm demo
```

Open `http://127.0.0.1:5173/#listen` (`node demo.mjs` works without pnpm; Ctrl+C stops it). Verifies bundled hashes and serves 83 audition previews. Terminal check: `pnpm demo -Check -Port 5307` (exits 0; verifies 142 files, 83 previews, restricted routes). Browser check: `pnpm exec playwright install chromium` then `pnpm demo -BrowserCheck -Port 5307`.

### Hosted Disconnected Verification

1. Open [stemproof.vercel.app/#listen](https://stemproof.vercel.app/#listen) in Chromium (no login or wallet).
2. **Switch campaign -> Northstar Spring -> Review offline**: save both private WAVs, Spring brief, `review-kit.spteam` and the offline verifier HTML.
3. Close, select **Northstar Winter -> Review offline**, save only the Winter brief.
4. Disconnect. Open the saved HTML, drop both WAVs, Spring brief and `review-kit.spteam`; then drop **only** the Winter brief to watch verdicts flip. (Real handoffs require independently obtained `brief.json`, `policy.json` and `validators.toml`.)

### Build from Source (Windows x64)

Install Git, PowerShell 7 (`pwsh`), MSVC Build Tools + Windows SDK, rustup, Node.js 24.x, pnpm 10.22.0, Rust 1.93.0 (`wasm32v1-none`, `wasm32-unknown-unknown`), Stellar CLI 30.0.1 and wasm-bindgen CLI 0.2.130 (pins in [`docs/build/toolchain.md`](https://github.com/zaikaman/StemProof/blob/main/docs/build/toolchain.md)).

```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm demo:source
```

Builds contracts, `dist/stemproof.exe`, WASM and web apps, verifies deployment hashes, replays the archived multitrack purchase and opens localhost. Run `pnpm demo:package` to refresh the bundled snapshot. For a local connected backend (PostgreSQL 17, temp storage, API `:8788`, Vite `:5173`), start Docker Desktop, install pinned `exnode.exe` (`EXNODE_PATH`), leave `WORKSPACE_API_ORIGIN` unset and run `pnpm dev`.

## Offline Verification & Exact-Cut Delivery

![Disconnected verifier with Winter brief: Master B passes while Master A fails Campaign and rights.](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/winter-offline.png)

Verify both masters against both briefs with `dist/stemproof.exe` (expected exit codes: **`0, 1, 1, 0`**):

```powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/b.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/b.json @trust --json
```

Shared stereo PCM digest: `26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89`. Distinct edition digests: `4215e8e11de76691e03fda2fc230d5344e4e658af0f906c69ffd10cbb241989f` (A) and `65cd58eaf9b94400b275276d2b750cf590699982502e9ef67cf28e2d019d95e3` (B).

| File (Spring brief) | Exit | Verdict & key reason |
| --- | ---: | --- |
| `fixtures/masters/a.wav` | 0 | Pass · `PCM_MATCH`, `EDITION_VALID`, `SCOPE_MATCH`, `TRANSFERS_MATCH` |
| `fixtures/masters/b.wav` | 1 | Fail · `CAMPAIGN_MISMATCH` (`TRANSFERS_MATCH` passes) |
| `fixtures/tampered/sample.wav` | 1 | Fail · `PCM_MISMATCH` at frame 1, ch 0 (payment passes) |
| `fixtures/tampered/receipt.wav` | 1 | Fail · `WRONG_ORDER` (audio matches) |
| `fixtures/masters/stripped.wav` | 2 | Unknown · `EVIDENCE_MISSING` |
| `stripped.wav --backup a.stpf` | 0 | Pass · `BACKUP_USED` |
| `fixtures/masters/recut.wav` | 0 | Pass · 6 s edition reusing original Spring payment |

Exit codes: `0` pass, `1` fail/malformed, `2` unknown/incomplete, `3` usage/I/O error. Run `./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust` to assert both campaigns, swapped proofs, altered sample, reordered events and wrong network.

**Multitrack exact-cut (`pnpm demo:arrangement`).** Replays 5 clips / 4 licenses (`fixtures/receipts/arrangement`), asserts 4 transfers to 3 wallets, compares CLI and WASM reports and emits three `stemproof/brief/2` briefs in `dist/arrangement`: `rehearsal-pass.json` (exact length -> Pass), `rehearsal-fail.json` (1 frame shorter at 48 kHz -> Fail), `rehearsal-unknown.json` (requires latest online decision -> Unknown offline). Payment passes in all three.

## Stellar 2026 Features & Private Compliance

| Capability | Status | Design & boundary |
| --- | --- | --- |
| ZK campaign compliance | Unified v4 | Groth16, BN254, Poseidon (CAP-74/75). Proves fee floor, edit flags and window against a pre-payment brief commitment. Redacted export drops price, floor, client name and agreement. Single-payment; single-operator setup (no ceremony). |
| Confidential payouts | Local/experimental | ERC-7984, Noir, UltraHonk (mode 1 in v4; pilot `CCXCWO...`). Scoped view key reveals amount to authorized reviewers. Wallets stay public. Single-recording; beta verifier `0.2.0-beta.1`. |
| Hybrid PQ signatures | Unified v4 | Ed25519 + ML-DSA-44 (CAP-87). Musicians co-sign grants with a bound PQ key (inline on v4; registry pilot `CC7FIA...`); verifier checks hybrid editions separately. |
| Multi-asset & muxed routing | Unified v4 | XLM or USDC checkout (CAP-84) up to 16 licenses per currency. Stellar W-addresses route shared treasuries by ID. Earlier pilot `CD4T5L...` predated SEP-53. |
| Passkey smart accounts | Pilot contract | CAP-0071. Campaign budget, per-order cap, expiry, allowlisted checkout and revocation. Hardened `CCPJT6...` targets v4; older accounts (`CDEJU4...`) cannot upgrade in place. |
| Supervisor delegated pay | Pilot contract | x402 / MPP. Checks delegate limits and signed rights, escalates exceptions to humans, quarantines inconsistent receipts. |
| CLAP audio matching | Local/experimental | Browser worker compares 512-value embeddings (mono 48 kHz; 2,408 ms cold, 1,353 ms warm on loopback). Audio stays local. |
| Crash-safe checkout | Unified v4 | Saves tx hash before broadcast. Restart recovers order, serves gated originals and verifies WAV without paying twice. |
| Governed upgrades | Pilot contract | CAP-85/86. Preserves orders, PQ keys and ZK vkeys across migration. Tested on isolated fleet `CDBPXT...`; rollback local only. |

**Eight wallet-free vectors** in [Developers](https://stemproof.vercel.app/#developers) (**Version 4 test vectors**):

| Vector | Expected | Establishes |
| --- | --- | --- |
| Hybrid grant | Pass · `PQ_MATCH` | Both sigs + wallet binding (local example; issues no license) |
| USDC treasury | Pass · `ASSET_MATCH`, `MUXED_PAYEE_MATCH` | Asset + full routing IDs at ledger 6447218 |
| Delegated purchase | Pass · `DELEGATION_VALID` | Historical [ledger 6452728](https://horizon-testnet.stellar.org/transactions/c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7) delegate (not current authority) |
| No view key | Unknown · `VIEW_KEY_MISSING` | Amount undisclosed |
| Matching key | Pass · `CONFIDENTIAL_MATCH` | Opening matches this payment |
| Wrong key | Fail · `CONFIDENTIAL_MISMATCH` | Another opening fails, even for same amount |
| Matching brief | Pass · `ZK_PROOF_MATCH` | Redacted Groth16 proof matches original commitment |
| Wrong brief | Fail · `ZK_INPUT_MISMATCH` | Different commitment rejected |

![Developers panel returning Pass and ZK_PROOF_MATCH for the original brief commitment.](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/private-brief.png)

Offline CLI checks (expected exits: **`0, 1, 2, 0, 1`**; only the matching opening reveals `70,000,000` stroops / 7 test XLM):

```powershell
$p = 'fixtures/compliance/studio.stpf'
./dist/stemproof.exe verify-compliance $p --brief fixtures/compliance/studio.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-compliance $p --brief fixtures/compliance/brief.txt --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
$r = 'fixtures/confidential/zk-studio.conf'
./dist/stemproof.exe verify-confidential $r --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $r --view-key fixtures/confidential/zk-studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $r --view-key fixtures/confidential/studio.spview --policy fixtures/confidential/zk-policy.json --validators fixtures/trust/validators.toml
```

## Stellar Testnet Evidence

All records are **Stellar Testnet** (Dec 2026; UTC ledger dates may precede UTC+7 rehearsal dates). Historical replays rely on archived proofs; Testnet resets may expire explorer history.

### Protocol 30 Contracts

| Contract | Profile / metadata | ID |
| --- | --- | --- |
| Studio · unified v4 (active) | `testnet-p30-20261227-v4` · ledger 6468392 · WASM `88c94ea2...60449` ([deploy tx](https://horizon-testnet.stellar.org/transactions/164910b728cd5d3fe40b4da90928134cbb72c3649f60c5f887a2ba6d5740b1f6)) | `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ` |
| Smart account (hardened) | Dec 27 checkout-only delegate account | `CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD` |
| Private/standing (archived) | `testnet-p30-20261221-v3-2` · ledger 6360655 | `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7` |
| Multitrack (archived) | `testnet-p30-20261219-v3-1` · ledger 6334216 | `CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF` |
| Guided pair / 3-slot (archived) | `testnet-p30-20261218-v2-1` · ledger 6301544 · native SAC `CDLZFC3S...CYSC` | `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` |

### Spring Payout Trace (Ledger 6301558)

![Master A receipt on Stellar Testnet showing matched transfers of 2, 3 and 4 test XLM.](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/spring-receipt.png)

Spring full hash: `dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761` (fee 171,779 stroops). Winter full hash: `699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee` (ledger 6301576, fee 171,931 stroops).

| Recording | Testnet payout wallet | Test XLM | Stroops |
| --- | --- | ---: | ---: |
| Drums | `GABFKLUOACNTKUVP5QKQD6IU6FZRQCYBUQNEMBMKFPUJVCY2PYA22H3A` | 2 | 20,000,000 |
| Bass | `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 3 | 30,000,000 |
| Keys | `GD2S77FK4PCSCHRAYFZ5GA7DMF3LZ37CEM34TYKHKVYMJNECUQYRDQCY` | 4 | 40,000,000 |

Archive check: `./dist/stemproof.exe proof fixtures/receipts/a/order.json --proof fixtures/receipts/a/proof.json --policy fixtures/trust/policy.json --validators fixtures/trust/validators.toml` (swapping `b/proof.json` fails `WRONG_ORDER`).

### Purchases & Rehearsals (Dec 18-27, 2026)

| Run | Ledger | Transaction | Payouts · fee (stroops) · notes |
| --- | ---: | --- | --- |
| Spring (replay) | 6301558 | [`dee93ffa...2761`](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | 2+3+4 XLM · 171,779 · Master A |
| Winter (replay) | 6301576 | [`699aa323...72ee`](https://stellar.expert/explorer/testnet/tx/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | 2+3+4 XLM · 171,931 · Master B, same PCM |
| Self-owned drums | 6311881 | [`25cee317...8627`](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) | 0+3+4 XLM · 177,676 · no self-transfer |
| Multitrack (replay) | 6334243 | [`6963f42b...e50b`](https://stellar.expert/explorer/testnet/tx/6963f42b9b575c0134a7303c31b349ddc5222765d41efd47899e85cd173ee50b) | 4x2 XLM · 5 clips, 4 licenses, 3 wallets |
| Private counteroffer | 6360708 | [`87049127...8c37`](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) | 2+2+7 XLM · 230,197 · Golden Chords recut |
| Phase 11 recovery | 6469604 | [`02d9a403...0447`](https://horizon-testnet.stellar.org/transactions/02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447) | 1+2+3 XLM · `1708049` + local Phase 11 edits |
| Phase 12 v4 recovery | 6470076 | [`2fe04b47...ddf6`](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) | 1+2+3 XLM · 54,699 · 221,757 B proof; unauth 403, buyer 200 |
| Phase 12 3-slot | 6471170 | [`ff660c6e...75f3`](https://horizon-testnet.stellar.org/transactions/ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3/operations) | 2+3+4 XLM · 7,740,378 · 189,945 B proof; CLI == WASM |
| Hardened delegate | 6473284 | [`7700eb4c...6a03`](https://stellar.expert/explorer/testnet/tx/7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03) | 1 XLM on v4 · 64,288 · direct transfer & bad origin refused |

**Fee spread note.** Both `6470076` and `6471170` paid the 100-stroop base inclusion fee. The ~141.5x spread came from inline Soroban restoration of archived `CC67EHHX...` and its 13,287-byte WASM (7,704,527 stroops rent, 99.54%) vs 26,549 stroops rent on live v4. An earlier order ([`1fb6bd92...4a11`](https://horizon-testnet.stellar.org/transactions/1fb6bd926d27d9093b2a5946cb5c47ec186c66076ef9328baf7d1ac6d1374a11), ledger 6469963) settled before its browser run timed out. Phase 12 WAVs stayed private.

### Earlier Eight-Capability Testnet Runs (Dec 25-27)

| Capability | Earlier contract | Ledger · tx | Limit / local check |
| --- | --- | --- | --- |
| Hybrid PQ | `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` | [6441039 · `d00a65a4`](https://horizon-testnet.stellar.org/transactions/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6/operations) | Registered + inline keys |
| USDC + muxed | `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` | [6447218 · `9e96296c`](https://horizon-testnet.stellar.org/transactions/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028/operations) | 3x10,000 units (`CBIELTK6...DAMA`), routing IDs 70001-70003; pre-SEP-53 pilot; fee 146,192 |
| Passkeys | `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V` | [6448917 · `c8051778`](https://horizon-testnet.stellar.org/transactions/c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c/operations) | 10 XLM delegated spend (fee 63,616); revoke/expiry/cap local |
| Supervisor | Same as passkeys | [6452995 · `7710705d`](https://horizon-testnet.stellar.org/transactions/7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358/operations) | 3x2 XLM; quarantine & escalation tested locally |
| Confidential | `CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK` | [6457438 · `34e6cfb0`](https://horizon-testnet.stellar.org/transactions/34e6cfb037801096010da35a8f5dbd5b0e0bfa14f0e6c57fb875dd418fdb6369/operations) | Opening private; public wallets; experimental |
| ZK compliance | `CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK` | [6458143 · `0be318a8`](https://horizon-testnet.stellar.org/transactions/0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674/operations) | Single-operator Groth16; no ceremony |
| Upgrades | `CDBPXTZ4PSMPJ5RTN4B4EDABXF4DTS2DHPX5WPZ3IVQARLSBUAIS77LH` | [6464265 · `fb220798`](https://horizon-testnet.stellar.org/transactions/fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b/operations) | Isolated fleet; rollback local only |

## Core Workflow & Developer Platform

![Night Ferry in Marketplace: shared 124 BPM, A minor, Cabin Lights locks gain and fades.](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/night-ferry-marketplace.png)

- **Publish & Marketplace.** WAV/FLAC/AIFF/MP3/OGG (<=120 s), local BPM/key/energy/loudness estimates, Ed25519 grants (+ optional ML-DSA-44). Previews public; originals gated. 72-recording demo catalog (83 previews), incl. **Night Ferry** & **Golden Chords** (no recut). ([Guide](https://github.com/zaikaman/StemProof/blob/main/docs/guides/campaign-workflow.md))
- **Studio & editions.** Drafts: 32 sources, 64 ch, 512 clips (128 MiB PCM, <=120 s). Checkouts: 1-16 unique stems (>=1 paid external; self-owned `0 XLM`; repeats price once). Exports 48 kHz stereo PCM16 WAV + MP4/WebM sync, markers, manual VO ducking, JSON cue sheets. Editions reuse original payment: **30/15/6 s recuts**, **instrumental**, **clean**, **VO bed**, **alternate ending**. ([Guide](https://github.com/zaikaman/StemProof/blob/main/docs/guides/commercial-editions.md))
- **Private offers, reviews & sync.** Off-chain custom negotiations (accept/decline/counteroffer). 72 h draft or 1/3/7 d licensed review links (no wallet), comments, signed receipts, `stemproof/brief/2` (1-64 editions). IndexedDB (`.spmix`), encrypted wallet sync, passphrase `.sporder` backups.
- **Supervisor AI (optional).** `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL=gpt-6-luna`. Drafts/searches catalog; cannot grant rights or spend without bounded delegate. Direct listening disabled; keep private inputs out.
- **SDK & webhooks.** [`@stemproof/verify`](https://github.com/zaikaman/StemProof/blob/main/sdk/README.md) (offline ES module, embedded Rust WASM, zero runtime deps): `verify({ wav, brief, policy, validators, backup })`. Download `verify.tgz`, `SHA256SUMS`, `intake.mjs`; verify hash, `npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz`, `node intake.mjs a.wav b.json policy.json validators.toml` (exits 1). HMAC-SHA256 `stemproof/event/1` webhooks (`payment.confirmed`, `review.commented`, `review.decided`), up to 8 attempts. ([Guide](https://github.com/zaikaman/StemProof/blob/main/docs/guides/developer-platform.md))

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

1. **Grant.** Signed recording digest, payout, edit flags, agreement commitment and UTC window (private offers add buyer + salted terms commitment).
2. **Authorization.** Contract enforces payer auth, slot order, unique sources, signatures, windows, price floors and requested rights (use code 1; private offers require exact signed price/rights).
3. **Atomic settlement.** `contracts/checkout/src/settle.rs` writes a marker keyed by payer + order ID and calls the SAC per external stem. Any failure rolls back everything. Replay returns `AlreadySettled`; changed digest returns `OrderConflict`.
4. **Evidence.** `exnode` collects archived ledger proof; Externalize Core authenticates the ledger, inclusion, envelope, returned digest and ordered events.
5. **Edition.** Verifier streams the signed recipe over supplied originals, comparing both stereo channels frame by frame against the WAV and brief.

| Path | Responsibility |
| --- | --- |
| `contracts/checkout`, `contracts/arrangement`, `contracts/smart-account` | Atomic 3-slot & 1-16 slot Soroban checkouts, CAP-0071 account, rollback tests |
| `crates/audio`, `crates/package` | PCM digests, integer renderer, recipes, signatures, WAV chunks, `.stpf` |
| `crates/verification`, `crates/wasm`, `crates/cli` | Shared verifier, 53 WASM exports, native `stemproof` CLI |
| `circuits/private-terms` | Circom/Poseidon compliance circuit (Groth16, BN254) |
| `packages/stellar`, `packages/ui` | Wallet/smart-account client, bindings, deployment registry, UI |
| `apps/studio`, `apps/verifier` | Marketplace, mixer, publishing, reviews, comparison, Developers |
| `apps/workspace-service`, `apps/receipt-service` | Catalog, gated originals, offers, sync, webhooks, `exnode` collector |
| `sdk`, `fixtures`, `tests`, `docs/threats.md`, `docs/guides/*` | `@stemproof/verify`, `intake.mjs`, fixtures, parity/E2E, STRIDE threat model, guides |

## Engineering Evidence & Reproducibility

Results: CI [`52203153761`](https://github.com/zaikaman/StemProof/actions/runs/52203153761), [`21303ac`](https://github.com/zaikaman/StemProof/commit/21303acb5b80cef9a5bc088489ffb4f23db8b3f3) (Dec 28; controlled inputs, not an audit or mainnet guarantee):

| Check | Result |
| --- | --- |
| Contract invariants | 12/12 passed across both compiled arrangement variants |
| Suites | 208 Rust · 873 Vitest · 93 Chromium E2E (0 skipped/flaky) · 53 WASM exports |
| Parity | 59/59 adversarial cases identical across CLI, WASM and SDK |
| Offline benchmark | 0 HTTP(S)/WS attempts; 517 ms cold, 185-447 ms warm (5 runs) |
| Reproducibility | Two Windows builds (opposite Git EOL settings) matched 9 artifacts + both lockfiles |
| Static & security | Typechecks passed; 0 lint errors/warnings (703 files); dep & secret scans passed |
| Coverage | Rust lines 97.88% · TS lines 93.82%, branches 85.68%, funcs 95.23%, stmts 92.74% |
| Mutation | CI (`21303ac`): Contracts 315/324 · Rust 93.54% (`settlement.rs` 42/50) · TS 1,073/1,079. Local post-fix (uncommitted): Contracts 318/318 killable (5 excluded, 53 unviable) · Rust 522/522 killable (3 excluded, 44 unviable; `settlement.rs` 50/50) · TS 1,079/1,079 raw |
| 16-grant size est. | Local Soroban host sim: 62,620 B (registered keys), 83,612 B (inline keys) |

**Live checks (Dec 28).** `pnpm verify:testnet` passed **17/17**: v4 WASM hash (Soroban RPC), 13 Testnet txs/payouts (Horizon), [Heroku `/ready`](https://stemproof-backend-aeb5366dd044.herokuapp.com/ready), [`/api/v2/capabilities`](https://stemproof.vercel.app/api/v2/capabilities) & [`/api/v3/capabilities`](https://stemproof.vercel.app/api/v3/capabilities) (200). Phase 12 (`d21b65a`, Dec 27): 204 Rust, `settlement.rs` 53/61, 45 UI states at 320-1440 px (both themes, no physical screen reader).

```powershell
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets -- -D warnings
pnpm typecheck; pnpm test; pnpm quality; pnpm verify:testnet
```

`pnpm quality` emits `dist/quality/report.md`, `verification-matrix.json`, `contract-invariants.json` and `build-manifest.json`. Docker suites: `./apps/workspace-service/test.ps1 -Suite core`, `./scripts/smoke-collector.ps1`, plus `node scripts/check-sdk.mjs`.

## Trust Assumptions, Config & License

A **Pass** means supplied evidence supports this audio, purchase and intended use under the selected policy. It does **not** prove copyright ownership, clear third-party samples or guarantee distributor acceptance. See [`docs/threats.md`](https://github.com/zaikaman/StemProof/blob/main/docs/threats.md) (STRIDE) and [`docs/operations/full-orbit-trust.md`](https://github.com/zaikaman/StemProof/blob/main/docs/operations/full-orbit-trust.md).

- **Identity & brief:** Ed25519/ML-DSA-44 verify signing keys, not legal ownership. `brief.json` and `delivery-brief.json` are unsigned; confirm independently.
- **Quorum & availability:** Example `validators.toml` uses 2-of-3 SDF Testnet validators in one org. Settlement is atomic; archive collection and original downloads run afterward and can fail or expire.
- **Privacy & freshness:** Public txs expose addresses, amounts and commitments; audio/agreements stay off chain. Workspace operator can read hosted negotiations and synced state. Review links grant access to any holder. Offline review cannot see later decisions or revocations.
- **Experimental limits:** Groth16 compliance used a single-operator setup (no ceremony). Confidential ERC-7984/UltraHonk pilot covers 1 recording with public wallets and beta verifier `0.2.0-beta.1`. Fleet rollback ran locally only. Controlled Testnet accounts and synthetic audio; no mainnet spend or real adoption metrics.

**Connected-hosting env vars (no secrets in frontend):** `WORKSPACE_ORIGIN`, `WORKSPACE_NETWORK`, `WORKSPACE_PROFILE`, `WORKSPACE_CHECKOUT`, `DATABASE_URL` (`sslmode=verify-full`), `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_JURISDICTION`, `WORKSPACE_API_ORIGIN`, `WORKSPACE_BIND`, `PORT`, `EXNODE_PATH`, `REVIEW_SIGNING_SEED`, `REPORT_OPERATORS`, `STEMPROOF_WEBHOOK_URL`, `STEMPROOF_WEBHOOK_SECRET` (32+ chars), `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL=gpt-6-luna`. Template: [`.env.example`](https://github.com/zaikaman/StemProof/blob/main/.env.example).

**License & credits:** Software under [MIT](https://github.com/zaikaman/StemProof/blob/main/LICENSE). Third-party notices in [`THIRD_PARTY_NOTICES.md`](https://github.com/zaikaman/StemProof/blob/main/THIRD_PARTY_NOTICES.md) and [`demo/notices.zip`](https://github.com/zaikaman/StemProof/blob/main/demo/notices.zip). Music licenses are separate from software. Demo audio is original deterministic synthesis. Stellar proof verification uses pinned Externalize Labs Core and `exnode`.
