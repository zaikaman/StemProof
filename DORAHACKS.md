# StemProof | Which mix can you send?

[Play the demo](https://stemproof.vercel.app/#listen) · [Video demo](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Public source and setup](https://github.com/zaikaman/StemProof#how-to-run) · [Stellar Testnet checkout](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD) ([Stellar Lab Verified Build](https://lab.stellar.org/r/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD))

A client asks for the Winter ad. The editor finds two identical 15-second mixes. Both were paid for. Sending the Spring copy would deliver the right sound under the wrong license.

**StemProof lets an editor verify a music license from the delivered WAV, offline.** Musicians sign the terms for their recordings. A producer mixes the stems and pays every musician in one atomic Soroban checkout. The editor switches the client's brief offline to confirm which copy matches, or checks a **PLONK compliance proof** without exposing negotiated fees.

### Privacy cost tradeoff

Real **Stellar Testnet** fees on [`CC4NM2E7…`](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD), circuit size from `compliance.r1cs` / `plonk.zkey`, and 10-run local medians from `dist/stemproof.exe` (`verify` rebuilds the full WAV mix; `verify-compliance` verifies the `.stpf` proof without PCM).

| Mode | Testnet fee | Overhead vs Spring public | Circuit gates | Offline verify (median) |
| --- | ---: | ---: | --- | ---: |
| Spring public (3 payouts) | 82,260 stroops | 1.00× | None | 101.7 ms |
| Winter public (3 payouts) | 82,260 stroops | 1.00× | None | 100.3 ms |
| Spring PLONK (1 private) | 177,271 stroops | **2.15×** (+95,011) | 10,531 PLONK (5,324 R1CS, 2^14) | 37.9 ms |
| Winter PLONK (1 private) | 263,556 stroops | **3.20×** (+181,296) | 10,531 PLONK (5,324 R1CS, 2^14) | 39.3 ms |

## Try it without a wallet

Open [the two masters](https://stemproof.vercel.app/#listen) in Chromium. Or run a 5-second zero-clone check with Node.js 22+ to verify both `checkout_v4` purchases and all three Testnet XLM payouts directly on Stellar Horizon:

```sh
node --input-type=module -e "const c='0000001200000001b8d6689fe0a7f47d091b97c3680fdd4da7f760076ddc9fbdc74d4a8a17231503',m='0000000f0000000b636865636b6f75745f763400',want=['2.0000000 GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4','3.0000000 GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM','4.0000000 GDSCA46T5JPP5FFALEIUMDTSG4WCX7RH6U2YZ3JWGTQT3DL27VSTN6VB']; const rows=await Promise.all([['Spring (Master A)','9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62'],['Winter (Master B)','4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d']].map(async([name,h])=>{const r=await fetch('https://horizon-testnet.stellar.org/transactions/'+h+'/operations',{signal:AbortSignal.timeout(10000)}); if(!r.ok) throw Error(name+' HTTP '+r.status); const op=(await r.json())._embedded.records[0],p=i=>Buffer.from(op.parameters[i].value,'base64').toString('hex'); const pay=op.asset_balance_changes.filter(x=>x.type==='transfer'&&x.asset_type==='native').map(x=>x.amount+' '+x.to).sort(); if(!op.transaction_successful||p(0)!==c||p(1)!==m||pay.join()!==want.join()) throw Error(name+' mismatch'); return name+' OK | checkout_v4 | '+op.created_at+' | '+pay.map(s=>Number(s.split(' ')[0])+' XLM -> '+s.split(' ')[1].slice(0,8)).join(', ')})); console.log(rows.join(String.fromCharCode(10)))"
```

To run the full player locally, clone [the repository](https://github.com/zaikaman/StemProof) and run `pnpm demo` with Node.js 22.18+ and pnpm 10.22.0. The demo needs no install, credentials or environment variables; on first run, `demo.mjs` fetches `browser.json.gz` from the GitHub Release (or `STEMPROOF_DEMO_URL`) and verifies its SHA-256 against `demo/SHA256SUMS`.

1. Play A and switch to B mid-song. Open **View receipt**. One checkout paid three musicians **2 + 3 + 4 Testnet XLM**.
2. Select **Check both licenses**. Master A passes for Spring. B fails with `CAMPAIGN_MISMATCH`.
3. Choose **Try another campaign → Northstar Winter**. Now B passes. Both payments remain valid. Download the matching PDF for the client.
4. Change one sample in B. Audio fails while the payment still passes. Restore B. Use **Review offline** to [repeat the comparison disconnected](https://github.com/zaikaman/StemProof/blob/main/docs/demo/rehearsal.md).

The player replays real project-controlled Stellar Testnet purchases from 31 December 2026. It never asks the judge to sign or spend.

To trigger a **live** transaction without a wallet while online, open [the hosted demo](https://stemproof.vercel.app/#listen) and select **Run fresh Testnet check** on the **Listen** screen before comparing (`pnpm demo` keeps external requests blocked for offline replay). It funds a disposable in-memory keypair via Friendbot, submits a fresh three-payout `checkout_v4` order, and verifies the confirmed ledger and transfers (60-second cooldown; Testnet XLM only; key discarded after signing).

## Why Stellar matters

An explorer can show three transfers. An audio fingerprint can identify the same mix. Neither answers the editor’s question about Winter. StemProof connects signed recording permissions to the order, certified Stellar execution and signed edit recipe. A shared Rust verifier checks the result in the browser, CLI and developer SDK.

That distinction matters again when the client orders a shorter ad. The [six-second Spring cut](https://github.com/zaikaman/StemProof/blob/main/docs/guides/commercial-editions.md) reuses the authorized purchase. Approve just that cut in the delivery brief and the full-length master stops qualifying, even though both versions share the same payment.

**CI and post-house integration.** Install the pinned [`v1.2.3` release tarball](https://github.com/zaikaman/StemProof/releases/tag/v1.2.3) (no npm account required) for the offline `stemproof-verify` CLI and copy-paste GitHub Action gate: [docs/INTEGRATE.md](https://github.com/zaikaman/StemProof/blob/main/docs/INTEGRATE.md).

**Real-stem benchmark.** An operator-run [CC0 benchmark](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/real-stems-benchmark.md) tests 12 third-party CC0 recordings, 104 unsettled CC0 + 25 historical Testnet matrix rows (exact CLI/WASM parity), and offline Chromium batch checks (7.05–7.40 files/s), showing that re-encoding strips embedded `stpf` chunks unless the `.stpf` sidecar travels alongside the WAV.

## Market fit

Target buyer: **direct-commissioned multi-stem teams**—indie ad teams, game/film post teams, and boutique composer collectives hiring 2–5 freelance players and shipping multi-cut campaigns (15-second masters, 6-second bumpers, seasonal or regional versions). Because payouts happen directly between producer and contributors, the checkout that splits payment mints the `.stpf` evidence—no legacy stock music library migration required (full table and boundaries: [README#market-fit](https://github.com/zaikaman/StemProof#market-fit)):

- **Problem scope:** Operational mix-ups between two *validly licensed* files after clearance is signed (delivering the paid Spring cut into Winter, shipping a 15s master for a 6s bumper brief, or losing provenance when audio is stripped). Not aimed at willful infringement, piracy, or platform-ToS disputes.
- **Dispute & ad-monitoring workflow:** [YouTube Help](https://support.google.com/youtube/answer/2797454?hl=en) states *"YouTube doesn’t know what content was properly licensed"* (30-day claimant response window). [ASCAP](https://www.ascap.com/help/royalties-and-payment/cue-sheets) uses [RapidCue](https://www.rapidcue.com/) cue sheets for 5+ minute infomercials; shorter commercials rely on third-party monitoring (MediaRadar, formerly Vivvix) and quarterly [Advertisement Claims](https://www.ascap.com/help/royalties-and-payment/payment/musicinadvertisements).
- **Broadcaster E&O & cue-sheet gate:** [CBC Business & Rights](https://www.cbc.ca/businessandrights/production-information/business-basics) requires *"third-party clearances (including music clearances)"*, *"errors and omissions insurance"* and a music cue sheet for collective societies.

**Wedge boundary:** Downstream reviewers run `stemproof-verify`, the standalone HTML verifier, PDF/JSON reports, and Studio JSON cue sheet offline with no wallet, **provided the upstream file originated with `.stpf` evidence from a StemProof checkout** (existing stock libraries do not emit it, and stripped files without backups return `EVIDENCE_MISSING`). StemProof does not stop willful infringement, prove copyright ownership, clear undisclosed samples, issue E&O coverage, file PRO claims, clear Content ID automatically, or make adoption or time-saved claims.

### Sample buyer artifacts

Committed outputs generated directly by the offline verifier (`dist/verifier.html#verify`) and Studio `exportCues` against `fixtures/orbit/` (details and preview images in [README#sample-buyer-artifacts](https://github.com/zaikaman/StemProof#sample-buyer-artifacts)):

| Artifact | Result summary | File |
| --- | --- | --- |
| Passing client review PDF (Master A vs Spring) | `PASS` (`0` failed), `PCM_MATCH`, `PERMISSIONS_MATCH`, `TRANSFERS_MATCH` | [PDF](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-a-pass.pdf) · [PNG preview](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-a-pass.png) |
| Failing client review PDF (Master B vs Spring) | `FAIL` (`3` failed): same PCM digest, `CAMPAIGN_MISMATCH`, settlement still `TRANSFERS_MATCH` | [PDF](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-b-fail.pdf) · [PNG preview](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-b-fail.png) |
| Multi-cut batch report (`stemproof/batch/1` + `stemproof/brief/2`) | `total: 4`, `eligible: 2`, `deliverable: 2` (`15s-master.wav` Yes, `6s-bumper.wav` Yes, `stripped-copy.wav` Review/`EVIDENCE_MISSING`, `wrong-campaign-copy.wav` No/`CAMPAIGN_MISMATCH`) | [`stemproof-batch.json`](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/stemproof-batch.json) · [`delivery-brief.json`](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/delivery-brief.json) |
| Studio cue-sheet JSON (`music-cues.json`) | Tracks `0`–`2` (`drums`/Maya, `bass`/Leo, `keys`/Ari), `durationFrames: 720000` (`00:15.000`), `start: 0`, per-track `termsDigest`/`agreementDigest`, `orderId`, `purchase.transaction` (`9de9342233ec...`) | [`music-cues.json`](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/music-cues.json) |

| Master A vs Northstar Spring (`PASS`) | Master B vs Northstar Spring (`FAIL`) |
| --- | --- |
| [![Passing client review PDF preview for Master A against Northstar Spring](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/artifacts/northstar-spring-master-a-pass.png)](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-a-pass.pdf) | [![Failing client review PDF preview for Master B against Northstar Spring showing CAMPAIGN_MISMATCH and TRANSFERS_MATCH](https://raw.githubusercontent.com/zaikaman/StemProof/main/docs/demo/artifacts/northstar-spring-master-b-fail.png)](https://github.com/zaikaman/StemProof/blob/main/docs/demo/artifacts/northstar-spring-master-b-fail.pdf) |

## Stellar 2026 features

**Private licensing (PLONK).** A musician proves a confidential payment meets a signed minimum, permitted edits and timing window against a committed brief. Two single-recording purchases combine ERC-7984 transfers with PLONK campaign proofs. In [Developers](https://stemproof.vercel.app/#developers), click **Matching brief** and **Wrong brief**. The same redacted receipt passes once and fails once. The three-musician WAV comparison uses separate public XLM purchases.

**CAP-71, CAP-84 and CAP-87 on Testnet.** Passkey smart-account delegation (capped spend, allowlisted checkout, over-cap rejected), muxed USDC treasury splits (`W`-address routing IDs `70001`–`70003`) and hybrid Ed25519 + ML-DSA-44 grants (on-chain registry + inline CAP-73 fallback) all have verified Testnet transaction hashes in the table below. The same Developers panel lets you inspect each claim locally ([expected results](https://github.com/zaikaman/StemProof#eight-interactive-checks)).

## Verify on Stellar Testnet

Checkout contract · [CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD) ([Stellar Lab Verified Build](https://lab.stellar.org/r/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD))

| Evidence | Contract | Stellar Expert | What to compare |
| --- | --- | --- | --- |
| Master A · Spring | `CC4NM2E7…` | [9de9342233ec…](https://stellar.expert/explorer/testnet/tx/9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62) | [Three payouts](https://github.com/zaikaman/StemProof/blob/main/docs/release/spring-trace.md), `82,260` stroops (ledger `6536660`) |
| Master B · Winter | `CC4NM2E7…` | [4e8448461d7a…](https://stellar.expert/explorer/testnet/tx/4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d) | Same audio samples, separate order, `82,260` stroops (ledger `6536661`) |
| Spring private license (PLONK) | `CC4NM2E7…` | [5cdb5f780254…](https://stellar.expert/explorer/testnet/tx/5cdb5f780254dcde113164c3666d15e2b85796959edb9ef814a25d2fc0a8cd12) | [PLONK receipt and brief](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/zk-compliance.md), `177,271` stroops (ledger `6536690`) |
| Winter private license (PLONK) | `CC4NM2E7…` | [8a7b11ff19df…](https://stellar.expert/explorer/testnet/tx/8a7b11ff19dfaf7f147905607b3de62ceeefc72c7bea0674cfadd42a599b1ca3) | Second payment and brief commitment, `263,556` stroops (ledger `6536683`) |
| CAP-71 · Passkey smart account | `CC4NM2E7…` | [a9fb0f4a8cb0…](https://stellar.expert/explorer/testnet/tx/a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92) | [`CBFMH2VE…`](https://stellar.expert/explorer/testnet/contract/CBFMH2VE3HYRRJBFYIMKPIF4MKQPOWP6VYVE2VPYNA55TQYBDSEF7R2J) (`5 XLM` cap, allowlisted) spent `2 XLM`, `105,695` stroops (ledger `6536671`); over-cap rejected |
| CAP-84 · Muxed USDC split | `CD4T5LJ…` | [9e96296c22f7…](https://stellar.expert/explorer/testnet/tx/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028) | 3 × `0.0010000 USDC` to mux IDs `70001`–`70003`, `146,192` stroops (ledger `6447218`, [`v4-assets`](https://github.com/zaikaman/StemProof/blob/main/fixtures/receipts/usdc/order.json)) |
| CAP-87 · Hybrid Ed25519 + ML-DSA-44 | `CC4NM2E7…` | [3bea18806570…](https://stellar.expert/explorer/testnet/tx/3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08) | 2 × `2 XLM`: [`register_pq_key`](https://stellar.expert/explorer/testnet/tx/a79c305af853552c864b41fec0c4543ea73819502caa12f1fa32cad1f0584232) + inline CAP-73 fallback, `104,676` stroops (ledger `6536700`) |

Run `pnpm verify:testnet --hosted` for read-only checks of the deployed code, registered key, all 13 transactions and hosted services. [Full hashes and fees](https://github.com/zaikaman/StemProof/blob/main/docs/release/transactions.md) · [Build and test instructions](https://github.com/zaikaman/StemProof/blob/main/docs/release/testing.md) · [CI](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) · [Attest Contracts](https://github.com/zaikaman/StemProof/actions/workflows/attest-contracts.yml)

Verify the deployed contract bytecode against GitHub-signed build provenance ([`Attest Contracts` run `52937983691`](https://github.com/zaikaman/StemProof/actions/runs/52937983691); [SEP-55 verified build provenance](https://github.com/zaikaman/StemProof/blob/main/docs/release/deployments.md#verified-build-provenance)):

```sh
stellar contract fetch --id CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD --network testnet --out-file cc4nm2e7.wasm
gh attestation verify cc4nm2e7.wasm --repo zaikaman/StemProof
```

## Extended workflows

Optional capabilities outside the core two-mix comparison, brief switch and PLONK compliance proof: [CLAP audio matching](https://github.com/zaikaman/StemProof#extended-workflows) (local browser worker), [x402 delegated buying](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/x402-agent-pay.md) (HTTP 402 + human approval gate), [commercial cue sheets](https://github.com/zaikaman/StemProof/blob/main/docs/guides/campaign-workflow.md#score-a-commercial) (JSON export outside WAV verdict), [governed fleet upgrades](https://github.com/zaikaman/StemProof/blob/main/docs/operations/fleet-upgrades.md) (2-of-2 upgrade and rollback rehearsal), and [checkout recovery](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/gate-a-recovery.md).

## Scope and trust

Testnet only. One operator controls the rehearsal accounts and both governance keys. The Winter proof witness is deliberately public test data. PLONK uses a public universal setup. The integration has no independent security audit. For a real delivery, obtain the client brief, policy and validator list independently. The report checks evidence against those inputs. Copyright ownership and undisclosed samples still require separate review.
