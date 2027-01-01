# StemProof

**Pre-delivery gate for commissioned multi-stem music: block wrong-campaign and wrong-cut deliveries before client handoff, even when both payments settled.**

A producer licenses drums, bass and keys for a campaign. Weeks later, an editor gets two identical mixes (or a 15-second master instead of a 6-second bumper). The waveforms match. Both receipts show the musicians got paid. **Only one license covers the job.** Run `stemproof-verify` offline: exit **`0`** clears delivery, **`1`** blocks (`CAMPAIGN_MISMATCH`, `EDITION_DURATION`), **`2`** holds (`EVIDENCE_MISSING`, `MULTIPLE_BACKUPS_MATCH`).

**[Play the demo](https://stemproof.vercel.app/#listen)** · [Video demo](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Where it fits](#first-buyer-and-automatic-proof) · [How to run](#how-to-run) · [Market fit](#market-fit) · [Unit economics](#measured-unit-economics) · [Testnet evidence](#stellar-testnet-evidence)

[![The Northstar demo with two playable masters and a receipt for three payouts](docs/demo/northstar-listen.png)](https://stemproof.vercel.app/#listen)

## First buyer and automatic proof

Commissioned teams already have to pay 2–5 musicians and keep split sheets. StemProof settles those payouts in one atomic Testnet transaction (`0.0082 XLM` measured for the 3-payout Spring/Winter runs) and emits the signed `.stpf` bundle automatically as the receipt—giving downstream editors offline QC with no wallet, database, or account. Stock music libraries are out of scope, and files without `.stpf` data return exit `2` (`EVIDENCE_MISSING`).

1. **First buyer (new commissions, no legacy library to migrate):** Indie ad teams, game/film post teams, and boutique composer collectives commissioning multi-contributor cues settle contributor payouts through `checkout_v4` + standing grants. That checkout mints the `.stpf` evidence alongside the delivered WAV.
2. **Downstream QC (no wallet, no database, no marketplace):** Any editor, client, or CI job gates those canonical WAV deliveries offline with `npx stemproof-verify` from [`verify.tgz`](docs/INTEGRATE.md) (exit `0` pass / `1` fail / `2` hold; `sdk/cli.mjs` supports `--backup` and `--evidence-dir`). To canonicalize WAV (8/16/24/32-bit, float, extensible), FLAC, or AIFF files (`ingest`), embed `.stpf` evidence (`embed`), or sign and verify lossy deliverables such as MP3/Opus/AAC (`rendition create`), use the [native CLI (`dist/stemproof.exe`)](#verify-a-delivery-from-powershell) — those commands are not bundled in `verify.tgz`.

### 10-second agency drop-folder check (zero Rust build)

Run the standalone intake script from the repository root (Node.js 22.18+):

```sh
node scripts/demo-intake.mjs
```

It stages four renamed copies of `fixtures/orbit/masters/` (`master-15s.wav`, `bumper-6s.wav`, `wrong-campaign.wav`, `stripped-no-backup.wav`) against the bumper-only [`stemproof/brief/2`](docs/demo/artifacts/bumper-only-brief.json) brief, plus `EDITION_DURATION` and `MULTIPLE_BACKUPS_MATCH` edge checks, prints a pass/block/hold summary table, and exits with the gate code (`1` for the mixed folder). You can also run it via GitHub Actions: [Intake Gate Demo](.github/workflows/intake-demo.yml) (`workflow_dispatch`).

Run individual checks directly with `npx stemproof-verify` (the last two examples stage generated files in `mktemp -d` so the repo root stays clean):

```sh
# Exit 0: PASS — 6s bumper approved, reuses original Spring payment
npx stemproof-verify fixtures/orbit/masters/recut.wav --brief docs/demo/artifacts/bumper-only-brief.json --policy fixtures/orbit/trust/policy.json --validators fixtures/trust/validators.toml

# Exit 1: BLOCK — CAMPAIGN_MISMATCH (Winter WAV vs Spring brief; settlement still valid)
npx stemproof-verify fixtures/orbit/masters/b.wav --brief fixtures/orbit/briefs/a.json --policy fixtures/orbit/trust/policy.json --validators fixtures/trust/validators.toml

# Exit 2: HOLD — EVIDENCE_MISSING (stripped WAV with no .stpf backup)
npx stemproof-verify fixtures/orbit/masters/stripped.wav --brief fixtures/orbit/briefs/a.json --policy fixtures/orbit/trust/policy.json --validators fixtures/trust/validators.toml

tmp="$(mktemp -d)"

# Exit 1: BLOCK — EDITION_DURATION (a.wav is 720,000 frames; brief asks for 288,000)
node --input-type=module -e "import {readFileSync,writeFileSync} from 'node:fs'; const b=JSON.parse(readFileSync('docs/demo/artifacts/delivery-brief.json','utf8')); b.editions=[{...b.editions[0],frames:288000}]; writeFileSync(process.argv[1],JSON.stringify(b))" "$tmp/bad-dur.json"
npx stemproof-verify fixtures/orbit/masters/a.wav --brief "$tmp/bad-dur.json" --policy fixtures/orbit/trust/policy.json --validators fixtures/trust/validators.toml

# Exit 2: HOLD — MULTIPLE_BACKUPS_MATCH (ambiguous .stpf backups sharing stripped PCM)
mkdir -p "$tmp/backups"
cp fixtures/orbit/masters/a.stpf "$tmp/backups/spring.stpf"
node --input-type=module -e "import {readFileSync,writeFileSync} from 'node:fs'; const w=readFileSync('fixtures/orbit/masters/b.wav'); for (let o=12; o+8<=w.length; ) { const n=w.readUInt32LE(o+4); if (w.toString('ascii',o,o+4)==='stpf') { writeFileSync(process.argv[1],w.subarray(o+8,o+8+n)); break } o+=8+n+(n&1) }" "$tmp/backups/winter.stpf"
npx stemproof-verify fixtures/orbit/masters/stripped.wav --evidence-dir "$tmp/backups" --brief fixtures/orbit/briefs/a.json --policy fixtures/orbit/trust/policy.json --validators fixtures/trust/validators.toml

rm -rf "$tmp"
```

See [docs/INTEGRATE.md](docs/INTEGRATE.md) for the pinned [`v1.2.7`](https://github.com/zaikaman/StemProof/releases/tag/v1.2.7) tarball install and GitHub Action gate.

## How to run

**[Open the hosted demo](https://stemproof.vercel.app/#listen)** in desktop Chromium. No wallet, account or install required.

For local replay, use **Node.js 22.18+** and **pnpm 10.22.0**. Clone while online. The demo needs no dependency install, environment variables or database; on first run, `demo.mjs` downloads the packaged capsule (`browser.json.gz`, ~72 MiB, from the [`v1.2.7` GitHub Release](https://github.com/zaikaman/StemProof/releases/tag/v1.2.7) or `STEMPROOF_DEMO_URL`) and verifies its SHA-256 against `demo/SHA256SUMS`. Subsequent runs stay offline.

**5-second zero-clone check** (Node.js 22+, no clone or install): verify both certified `checkout_v4` purchases and all three Testnet XLM payouts directly against Stellar Horizon.

```sh
node --input-type=module -e "const c='0000001200000001b8d6689fe0a7f47d091b97c3680fdd4da7f760076ddc9fbdc74d4a8a17231503',m='0000000f0000000b636865636b6f75745f763400',want=['2.0000000 GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4','3.0000000 GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM','4.0000000 GDSCA46T5JPP5FFALEIUMDTSG4WCX7RH6U2YZ3JWGTQT3DL27VSTN6VB']; const rows=await Promise.all([['Spring (Master A)','9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62'],['Winter (Master B)','4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d']].map(async([name,h])=>{const r=await fetch('https://horizon-testnet.stellar.org/transactions/'+h+'/operations',{signal:AbortSignal.timeout(10000)}); if(!r.ok) throw Error(name+' HTTP '+r.status); const op=(await r.json())._embedded.records[0],p=i=>Buffer.from(op.parameters[i].value,'base64').toString('hex'); const pay=op.asset_balance_changes.filter(x=>x.type==='transfer'&&x.asset_type==='native').map(x=>x.amount+' '+x.to).sort(); if(!op.transaction_successful||p(0)!==c||p(1)!==m||pay.join()!==want.join()) throw Error(name+' mismatch'); return name+' OK | checkout_v4 | '+op.created_at+' | '+pay.map(s=>Number(s.split(' ')[0])+' XLM -> '+s.split(' ')[1].slice(0,8)).join(', ')})); console.log(rows.join(String.fromCharCode(10)))"
```

```sh
git clone --depth 1 https://github.com/zaikaman/StemProof.git
cd StemProof
pnpm demo
```

With Node alone, run `node demo.mjs`. Open the printed loopback URL if needed. Stop with Ctrl+C. Use `node demo.mjs -Check` to verify the package without opening a browser.

The player replays certified **Stellar Testnet** purchases from 31 December 2026. No funds move during replay. The local `pnpm demo` capsule stays offline by design (`connect-src 'self'`). On [the hosted demo](https://stemproof.vercel.app/#listen), click **Run fresh Testnet check** on the **Listen** screen before comparing to execute a live `checkout_v4` purchase with a disposable in-memory keypair funded by Friendbot (no wallet required, 60-second cooldown, Testnet XLM only, key discarded after signing). It verifies ledger confirmation and all three payouts on [CC4NM2E7…](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD). Friendbot rate limits apply. The local catalog supports auditioning. Custom purchases in [hosted Studio](https://stemproof.vercel.app/#studio) still require network access and a funded Testnet wallet.

## Try the campaign switch

1. **Listen.** Switch between Master A and Master B mid-song. Open **View receipt** on A. One [Soroban checkout](https://stellar.expert/explorer/testnet/tx/9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62) paid drums **2**, bass **3** and keys **4 Testnet XLM**.
2. **Check both licenses.** For Northstar Spring, A passes. B reports `CAMPAIGN_MISMATCH`. Inspect **Payments** to see that B’s musicians were paid too.
3. **Try another campaign.** Choose **Northstar Winter**. B now passes. Download its matching PDF or save the JSON findings.
4. **Change one sample in Master B.** The audio check fails. Both payments still pass. Restore the sample.

| Independent client brief | [Master A](fixtures/orbit/masters/a.wav) | [Master B](fixtures/orbit/masters/b.wav) | Settlement |
| --- | --- | --- | --- |
| [Northstar Spring](fixtures/orbit/briefs/a.json) | **Pass** | Wrong campaign | Both pass |
| [Northstar Winter](fixtures/orbit/briefs/b.json) | Wrong campaign | **Pass** | Both pass |

**Repeat it disconnected.** Choose **Review offline** and save the two WAVs, review kit, offline verifier and one brief per campaign. Disconnect, open the downloaded HTML and load the WAVs, kit and Spring brief together. Replace just the brief with Winter. [Offline walkthrough](docs/demo/rehearsal.md) · [Missing evidence and backup recovery](docs/guides/offline-rehearsal.md)

<details>
<summary>Verify that the two mixes contain identical samples</summary>

Each example has 720,000 stereo frames at 48 kHz. The WAVs carry different signed evidence, so compare the PCM data chunks. This Node command uses the fixed 44-byte header of these two fixtures.

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {hash} from 'node:crypto'; for (const id of ['a','b']) { const w=readFileSync('fixtures/orbit/masters/'+id+'.wav'); console.log(id,hash('sha256',w.subarray(44,44+w.readUInt32LE(40)))) }"
```

Both print `1016e33b6f8bbb11a3b5eea8d326d5e1ec859e564aa65804f1415a08358b5ed5`. The [Rust test](crates/verification/tests/plonk.rs) also compares the samples byte for byte and checks the two independent purchases.

</details>

## Privacy cost tradeoff

Real **Stellar Testnet** fees on [`CC4NM2E7…`](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD), circuit size from `compliance.r1cs` / `plonk.zkey`, and 10-run local medians from `dist/stemproof.exe` (`verify` rebuilds the full WAV mix; `verify-compliance` verifies the `.stpf` proof without PCM).

| Mode | Testnet fee | Overhead vs Spring public | Circuit gates | Offline verify (median) |
| --- | ---: | ---: | --- | ---: |
| Spring public (3 payouts) | 82,260 stroops | 1.00× | None | 101.7 ms |
| Winter public (3 payouts) | 82,260 stroops | 1.00× | None | 100.3 ms |
| Spring PLONK (1 private) | 177,271 stroops | **2.15×** (+95,011) | 10,531 PLONK (5,324 R1CS, 2^14) | 37.9 ms |
| Winter PLONK (1 private) | 263,556 stroops | **3.20×** (+181,296) | 10,531 PLONK (5,324 R1CS, 2^14) | 39.3 ms |

## Market fit

The initial buyer is **direct-commissioned multi-stem production**—indie ad teams, game/film post teams, and boutique composer collectives hiring 2–5 freelance players and shipping multi-cut campaigns (15-second masters, 6-second bumpers, seasonal or regional versions). Because payouts happen directly between producer and contributors, no existing stock music library needs to emit `.stpf` files.

The specific error StemProof catches is **operational version and scope mix-up after clearance is already signed**: delivering the paid Spring cut into the Winter job, shipping a 15-second master when only a 6-second bumper is approved, or losing track of provenance when a file is stripped or re-exported. It does not target willful infringement, piracy, or platform-ToS disputes.

### Why existing tools miss this (Northstar Spring/Winter case)

| Check | Audio fingerprint / Content ID | Invoice / Stellar explorer | StemProof offline gate |
| --- | --- | --- | --- |
| Same mix vs altered audio | Matches (`1016e33b…`) | Blind | Exact PCM + diff kind (`uniform_gain`, `exact_trim_or_shift`, `sample_edit`) |
| Musicians got paid | Blind | Confirms transfer | Verifies certified `checkout_v4` transfers |
| Clears Winter brief, blocks Spring brief & wrong cut | Blind | Blind | Exit `0` / `1` / `2` against independent `brief/1` or `brief/2` |
| Survives FLAC/MP3 delivery | N/A | N/A | Embedded RFC 9639 FLAC block, `.stpf` recovery, signed `rendition/1` |

Intake context: [YouTube Content ID disputes](https://support.google.com/youtube/answer/2797454?hl=en) (*"YouTube doesn't know what content was properly licensed"*); [ASCAP Cue Sheet Corner](https://www.ascap.com/help/royalties-and-payment/cue-sheets) / [RapidCue](https://www.rapidcue.com/) / [Music in Advertisements](https://www.ascap.com/help/royalties-and-payment/payment/musicinadvertisements); and [CBC Business & Rights](https://www.cbc.ca/businessandrights/production-information/business-basics) (third-party music clearances, E&O insurance, SOCAN/Re:Sound cue sheets).

**Outside StemProof (non-claims):** StemProof requires upstream `.stpf` origination from a StemProof checkout (existing stock music libraries do not emit it), and does not stop willful infringement or uncleared platform audio use. It does not establish legal copyright ownership, clear compositions or undisclosed samples, provide E&O underwriting or attorney opinions, file PRO cue sheets or Advertisement Claims, police live social posts, or perform automatic Content ID whitelisting. No demand, pricing, or time-saved claims are made; rehearsals use project-controlled Testnet accounts.

### Sample buyer artifacts

Generated directly from the offline verifier (`dist/verifier.html#verify`) and Studio `exportCues` against the Northstar Spring/Winter Testnet fixtures (`fixtures/orbit/`). No hand-edited outputs.

#### Client review PDFs (Northstar Spring brief)

Both WAVs share identical PCM (`1016e33b…`, master digest `59801db5d1d9736dc1e150d0d7d022ee74ae6fee6976ee3fc35b18ed76f5103d`). Against Northstar Spring, Master A passes (`0` failed) and Master B fails with `CAMPAIGN_MISMATCH` (`3` failed) while its `TRANSFERS_MATCH` settlement check still passes.

| Master A vs Northstar Spring (`PASS`) | Master B vs Northstar Spring (`FAIL`) |
| --- | --- |
| [Open PDF (`northstar-spring-master-a-pass.pdf`)](docs/demo/artifacts/northstar-spring-master-a-pass.pdf) | [Open PDF (`northstar-spring-master-b-fail.pdf`)](docs/demo/artifacts/northstar-spring-master-b-fail.pdf) |
| [![Passing client review PDF preview for Master A against Northstar Spring](docs/demo/artifacts/northstar-spring-master-a-pass.png)](docs/demo/artifacts/northstar-spring-master-a-pass.pdf) | [![Failing client review PDF preview for Master B against Northstar Spring showing CAMPAIGN_MISMATCH and TRANSFERS_MATCH](docs/demo/artifacts/northstar-spring-master-b-fail.png)](docs/demo/artifacts/northstar-spring-master-b-fail.pdf) |

#### Multi-cut batch report (`stemproof/batch/1` with `stemproof/brief/2`)

Exported offline from **Check a folder of masters** using [`delivery-brief.json`](docs/demo/artifacts/delivery-brief.json) (`stemproof/brief/2` approving the 15s master and 6s bumper for Northstar Spring) against renamed copies of `a.wav`, `recut.wav`, `stripped.wav` (no `.stpf` sidecar), and `b.wav`. Result: **`total: 4`, `eligible: 2`, `deliverable: 2`, `missingEditions: []`**.

| File | Fixture | Frames (48 kHz) | Campaign | Payment | Approved edition | Deliver | Reason |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| `15s-master.wav` | `a.wav` | 720,000 | Pass | Pass | Pass | **Yes** | `EDITION_APPROVED` |
| `6s-bumper.wav` | `recut.wav` | 288,000 | Pass | Pass | Pass | **Yes** | `EDITION_APPROVED` (same `txHash`) |
| `stripped-copy.wav` | `stripped.wav` | 720,000 | Unknown | Unknown | Unknown | Review | `EVIDENCE_MISSING` / `EDITION_UNAVAILABLE` |
| `wrong-campaign-copy.wav` | `b.wav` | 720,000 | Fail | Pass | Fail | **No** | `CAMPAIGN_MISMATCH` / `EDITION_MISMATCH` |

Full output: [`docs/demo/artifacts/stemproof-batch.json`](docs/demo/artifacts/stemproof-batch.json) · Briefs: [`delivery-brief.json`](docs/demo/artifacts/delivery-brief.json) · [`bumper-only-brief.json`](docs/demo/artifacts/bumper-only-brief.json).

#### Studio cue-sheet JSON (`music-cues.json`)

Exported by `exportCues` in [`apps/studio/src/timeline/score.ts`](apps/studio/src/timeline/score.ts) using the decoded edit recipe from `fixtures/orbit/masters/a.wav`, signed order [`fixtures/orbit/receipts/a/order.json`](fixtures/orbit/receipts/a/order.json), and signer labels from [`fixtures/orbit/trust/policy.json`](fixtures/orbit/trust/policy.json) (audio-only replay; no picture file loaded). Editorial notes only; outside WAV verification.

Full output: [`docs/demo/artifacts/music-cues.json`](docs/demo/artifacts/music-cues.json). Excerpt (header + track 0):

```json
{
  "project": "Northstar Spring",
  "sampleRate": 48000,
  "purchase": {
    "campaign": "Northstar Spring",
    "orderId": "9405ab319616899bdd384e198fd8a9dcbd2b24e6a4b159fac9b3864025974848",
    "network": "Stellar Testnet",
    "transaction": "9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62"
  },
  "cues": [
    {
      "title": "drums",
      "artist": "Maya",
      "termsDigest": "d7405565a2371fb7cc0ebc8bbfa6cb3db595c854bee482607aa9e660f31f8129",
      "agreementDigest": "0440ac377566d0d0320a421dd314a04ae9790f0fa3a541ac47032a3722fa31d6",
      "payee": "GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4",
      "recording": "054e87c48b736805380d972cfa65862b1c47d68dc57bd5afbefb60ba1238fe73",
      "inTime": "00:00.000",
      "outTime": "00:15.000",
      "duration": "00:15.000",
      "durationFrames": 720000,
      "track": 0,
      "start": 0
    }
  ]
}
```

## Measured unit economics

Operating numbers measured strictly from existing **Stellar Testnet** traces ([`transactions.md`](docs/release/transactions.md)) and local desktop runs ([`real-stems-benchmark.md`](docs/acceptance/real-stems-benchmark.md), [`performance.md`](docs/acceptance/performance.md)). Testnet stroops only; no speculative USD projections or demand claims.

| Metric | Measured value | Basis |
| --- | --- | --- |
| Public 3-payout settlement fee | **0.0082 XLM** (`82,260` stroops Spring & Winter) | `checkout_v4` on `CC4NM2E7…`, Testnet ledgers 6536660 & 6536661 |
| PLONK single-payee settlement fee | **0.0177–0.0264 XLM** (`177,271` stroops Spring; `263,556` stroops Winter) | `checkout_v4` on `CC4NM2E7…`, Testnet ledgers 6536690 & 6536683 |
| Marginal cost per recut, rendition, or client review | **0 additional on-chain transactions** | When musician grants permit trimming/renditions (`recut.wav` reuses Spring tx `9de9342233ec…`) |
| CLI verification latency | **~95–188 ms / file** (`94.52 ms` CC0 median; `187.53 ms` Testnet median) | `dist/stemproof.exe verify --json` across 104 CC0 and 25 historical Testnet rows (includes Windows process spawn) |
| Offline Chromium batch throughput | **4.01–5.62 files/s** | 24-file and 48-file batches in `dist/verifier.html#verify` (`0` HTTP requests) |
| Peak renderer working set | **213–228 MiB** batches · **217–250 MiB** single/compare/max | Meets the **256 MiB** target across all measured workloads (down from `281–338 MiB` batches / `282.3–346 MiB` compare/max) |

## Stellar 2026 features

A Stellar explorer can confirm a transfer. To decide whether a client can use a particular cut, an editor also needs the signed grant, the edit history and the intended campaign. The seven [Testnet purchases](#stellar-testnet-evidence) below exercise public XLM splits and five buyer-facing protocol jobs:

| Capability | Concrete buyer job | Verified proof |
| --- | --- | --- |
| **PLONK** campaign compliance | Hide negotiated composer fee and agreement from the client PDF while proving terms satisfy the brief (BN254 + Poseidon, public universal setup). | [Two Testnet proofs](#private-campaign-compliance) · [Circuit and key checks](docs/operations/plonk.md) |
| **ERC-7984** confidential payouts | Conceal settlement amount on-chain while letting an auditor open one scoped transfer without exposing wallet secrets. | [Token evidence](docs/acceptance/zk-confidential.md) · Three view-key checks below |
| **CAP-71** passkey smart accounts | Enforce a junior editor spend cap and contract allowlist with P-256 passkey revocation. | [Ledger 6536671](https://stellar.expert/explorer/testnet/tx/a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92) · [Account policy](docs/acceptance/cap71-smart-account.md) |
| **CAP-84** USDC & muxed routing | Route label treasury splits to exact `W`-address mux IDs in Circle Testnet USDC; matching base wallet alone fails. | [Ledger 6556712](https://stellar.expert/explorer/testnet/tx/afc736a5f405600aadeb10da964f67bf7d93253300adc269c8f3ed6f778e932d) · [CAP-84 checks](docs/acceptance/usdc-cap84.md) |
| **CAP-87** hybrid signatures | Co-sign catalog archive grants with Ed25519 + ML-DSA-44 via `register_pq_key` and inline CAP-73 fallback. | [Ledger 6536700](https://stellar.expert/explorer/testnet/tx/3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08) · [CAP-87 checks](docs/acceptance/cap87-pq.md) |
| **x402** delegated procurement | Gate automated agent/music-supervisor purchases behind CAP-71 spend caps and explicit human approval. | [Procurement checks](docs/acceptance/x402-agent-pay.md) · **Delegated purchase** |
| **CLAP** audio matching | Search reference audio on device inside a browser worker without uploading unreleased client rough cuts. | [Supervisor workflow](apps/workspace-service/README.md#supervisor) · [Selection tests](apps/studio/src/supervisor/selection.test.ts) |

### Eight interactive checks

Open **[Developers](https://stemproof.vercel.app/#developers) → Version 4 test vectors**. Each button checks one claim locally. The two brief buttons use the Spring PLONK receipt. The other examples use a disposable signature sample or separate recorded Testnet evidence.

| Select | Expected result | What to look for |
| --- | --- | --- |
| Hybrid grant | Pass · `PQ_MATCH` | Both signatures and the wallet binding agree |
| USDC treasury | Pass · `ASSET_MATCH`, `MUXED_PAYEE_MATCH` | The asset and full payment route agree |
| Delegated purchase | Pass · `DELEGATION_VALID` | Authority at settlement, independent of current revocation status |
| No view key | Unknown · `VIEW_KEY_MISSING` | The reviewer cannot determine the amount |
| Matching key | Pass · `CONFIDENTIAL_MATCH` | The opening matches this transfer |
| Wrong key | Fail · `CONFIDENTIAL_MISMATCH` | An altered opening contradicts the receipt |
| Matching brief | Pass · `ZK_PROOF_MATCH` | The proof covers the supplied commitment |
| Wrong brief | Fail · `ZK_INPUT_MISMATCH` | The same proof cannot clear a different brief |

[![Developers panel showing the eight checks and the matching brief result](docs/demo/private-brief.png)](https://stemproof.vercel.app/#developers)

### Private campaign compliance

A musician wants to show that a negotiated fee meets a signed minimum while keeping the fee and agreement out of the client report. The **Golden Chords** examples each cover one confidential purchase. The three-musician WAVs above use public payouts.

1. Save the [Spring receipt](https://stemproof.vercel.app/examples/compliance/spring.stpf), [Winter commitment](https://stemproof.vercel.app/examples/compliance/winter.txt) and [Spring commitment](https://stemproof.vercel.app/examples/compliance/spring.txt) using **Save link as**. A local clone includes [all three files](fixtures/orbit/compliance).
2. Open the [offline verifier](https://stemproof.vercel.app/downloads/verifier.html) and select **Check private campaign compliance**. Load `spring.stpf` and `winter.txt`. Expect `ZK_INPUT_MISMATCH`.
3. Replace only the commitment with `spring.txt`. Expect `ZK_PROOF_MATCH` and export the passing compliance PDF.

The verifier checks the proof, the certified settlement and the supplied commitment. Check the WAV separately. A real client must supply the expected commitment independently. The Winter example deliberately publishes its synthetic witness for reproducibility. [Run the CLI checks](docs/acceptance/zk-compliance.md).

## Stellar Testnet evidence

**Checkout contract** · [CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD) ([Stellar Lab Verified Build](https://lab.stellar.org/r/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD))

| Purchase | Contract | Testnet transaction | What to inspect |
| --- | --- | --- | --- |
| Spring · Master A | `CC4NM2E7…` | [Ledger 6536660](https://stellar.expert/explorer/testnet/tx/9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62) | [One order, three payouts](docs/release/spring-trace.md) totaling 9 Testnet XLM (`82,260` stroops) |
| Winter · Master B | `CC4NM2E7…` | [Ledger 6536661](https://stellar.expert/explorer/testnet/tx/4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d) | A separate [signed order](fixtures/orbit/receipts/b/order.json) for the same audio (`82,260` stroops) |
| Spring · PLONK | `CC4NM2E7…` | [Ledger 6536690](https://stellar.expert/explorer/testnet/tx/5cdb5f780254dcde113164c3666d15e2b85796959edb9ef814a25d2fc0a8cd12) | [Redacted receipt](fixtures/orbit/compliance/spring.stpf) and committed brief (`177,271` stroops) |
| Winter · PLONK | `CC4NM2E7…` | [Ledger 6536683](https://stellar.expert/explorer/testnet/tx/8a7b11ff19dfaf7f147905607b3de62ceeefc72c7bea0674cfadd42a599b1ca3) | [Second receipt](fixtures/orbit/compliance/winter.stpf) with different public inputs (`263,556` stroops) |
| CAP-71 · Smart-account delegate | `CC4NM2E7…` | [Ledger 6536671](https://stellar.expert/explorer/testnet/tx/a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92) | P-256 passkey account [`CBFMH2VE…`](https://stellar.expert/explorer/testnet/contract/CBFMH2VE3HYRRJBFYIMKPIF4MKQPOWP6VYVE2VPYNA55TQYBDSEF7R2J) (`5 XLM` cap, `CC4NM2E7…` allowlisted) spent `2 XLM` (`105,695` stroops); over-cap rejected |
| CAP-84 · Muxed USDC split | `CC4NM2E7…` | [Ledger 6556712](https://stellar.expert/explorer/testnet/tx/afc736a5f405600aadeb10da964f67bf7d93253300adc269c8f3ed6f778e932d) | 3 × `0.0010000 USDC` to mux IDs `70001`, `70002`, `70003` (`313,093` stroops, [`usdc`](fixtures/receipts/usdc/order.json)) |
| CAP-87 · Hybrid Ed25519 + ML-DSA-44 | `CC4NM2E7…` | [Ledger 6536700](https://stellar.expert/explorer/testnet/tx/3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08) | 2 × `2 XLM`: slot 0 [`register_pq_key`](https://stellar.expert/explorer/testnet/tx/a79c305af853552c864b41fec0c4543ea73819502caa12f1fa32cad1f0584232), slot 1 inline CAP-73 fallback (`104,676` stroops) |

Run `pnpm verify:testnet --hosted` online. It reads the deployed executable and key, checks all 13 transactions (deployment, registration, Spring/Winter public & PLONK, CAP-71, CAP-84 and CAP-87), then checks the backend and both hosted capability endpoints. It sends no payments.

Verify the deployed contract bytecode against GitHub-signed build provenance from [Attest Contracts](https://github.com/zaikaman/StemProof/actions/workflows/attest-contracts.yml) (SEP-55 `source_repo=github:zaikaman/StemProof`; see [verified build provenance](docs/release/deployments.md#verified-build-provenance)):

```sh
stellar contract fetch --id CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD --network testnet --out-file cc4nm2e7.wasm
gh attestation verify cc4nm2e7.wasm --repo zaikaman/StemProof
```

[Master A receipt](docs/demo/spring-receipt.png) · [All 13 hashes and fees](docs/release/transactions.md) · [Deployment pins](fixtures/trust/v4-deployment.json) · [Fixture checksums](fixtures/orbit/index.json)

## From a musician’s grant to a client delivery

A musician publishes a stem with a payout destination, price and allowed edits. A producer auditions it in [Marketplace](https://stemproof.vercel.app/#marketplace), negotiates any extra rights and builds a mix in [Studio](https://stemproof.vercel.app/#studio). Soroban settles the order atomically. The editor can then check the delivered WAV with the client’s brief and return a readable PDF or machine-readable JSON.

**When the client asks for six seconds**, compare [Master A](fixtures/orbit/masters/a.wav) with its [authorized cut](fixtures/orbit/masters/recut.wav). Both can pass for Spring. [Approve only the six-second edition](docs/guides/commercial-editions.md#rehearse-the-delivery-matrix-offline) and repeat the review. Now only the cut qualifies, using the original payment.

## Architecture and engineering evidence

| Boundary | Implementation | Check |
| --- | --- | --- |
| Purchase | [Studio](apps/studio) builds the order. [Soroban](contracts/arrangement) checks grants and settles transfers. | [Atomicity tests](contracts/arrangement/src/test.rs) |
| Delivery | [Workspace service](apps/workspace-service) coordinates catalog access, certificate collection and private review. | [Connected setup and environment variables](docs/operations/vercel-heroku.md) · [Example configuration](.env.example) |
| Review | The [Rust verifier](crates/verification) powers the CLI, [browser WASM](apps/verifier) and [SDK](sdk/README.md). | [Native, SDK and browser comparison](scripts/check-sdk.mjs) · [Integrate CLI](docs/INTEGRATE.md) · [Developer integration](docs/guides/developer-platform.md) |

For CI or post-production intake without building from source, use the pinned [`v1.2.7` `stemproof-verify` tarball and GitHub Action gate](docs/INTEGRATE.md). Measured third-party stem results: [CC0 real-stem benchmark](docs/acceptance/real-stems-benchmark.md).

### Verify a delivery from PowerShell

After the [Windows source build](docs/release/testing.md#run-locally), run from the repository root.

```powershell
$trust = @('--policy','fixtures/orbit/trust/policy.json','--validators','fixtures/trust/validators.toml','--json')
./dist/stemproof.exe verify fixtures/orbit/masters/a.wav --brief fixtures/orbit/briefs/a.json @trust
./dist/stemproof.exe verify fixtures/orbit/masters/a.wav --brief fixtures/orbit/briefs/b.json @trust
```

Expect exit **0** for Spring and **1** for Winter. The second report should contain both `CAMPAIGN_MISMATCH` and `TRANSFERS_MATCH`. Missing evidence returns **2**. Only exit 0 clears a delivery.

Additional native CLI workflows (`dist/stemproof.exe` only; not bundled in `verify.tgz` / `sdk/cli.mjs`) for third-party intake, metadata stripping, and derived deliverables:

```powershell
# Canonicalize WAV (8/16/24/32-bit, float, extensible), FLAC, or AIFF to 48 kHz PCM16 (pure Rust; preserves stereo)
./dist/stemproof.exe ingest input.flac --out canonical.wav

# Embed verified stpf evidence in canonical WAV or RFC 9639 FLAC APPLICATION blocks without re-encoding
./dist/stemproof.exe embed lossless.flac --backup master.stpf --out proven.flac

# Recover stripped lossless deliveries from a directory of .stpf backups (refuses ambiguity with MULTIPLE_BACKUPS_MATCH)
./dist/stemproof.exe verify stripped.wav --evidence-dir backups/ --brief brief.json @trust

# Sign and verify a derived gain, trim, FLAC, MP3, Opus, or AAC rendition against its parent edition and grant flags
./dist/stemproof.exe rendition create --backup master.stpf --file delivery.mp3 --signing-key-file editor.seed --out delivery.rendition.json
./dist/stemproof.exe verify delivery.mp3 --backup master.stpf --rendition delivery.rendition.json --brief brief.json @trust
```

See [testing.md](docs/release/testing.md) to run the Rust, Vitest and Playwright suites locally, and [GitHub Actions](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) for revision-specific CI results, coverage and mutation checks.

## Extended workflows

Optional capabilities outside the core two-mix comparison, brief switch and PLONK compliance proof:

| Workflow | Summary | Docs and tests |
| --- | --- | --- |
| **Commercial cue sheets** | Load a local picture, snap clips to scene markers and export a JSON cue sheet (kept outside WAV verification). | [Score a commercial](docs/guides/campaign-workflow.md#score-a-commercial) |
| **Governed fleet upgrades** | Two-signature upgrade flow rehearsed on a disposable ledger for order/key preservation, refusal and rollback. | [Fleet rehearsal](docs/operations/fleet-upgrades.md) · [Migration tests](contracts/arrangement/src/test_migrate.rs) |
| **Checkout recovery** | Resume an interrupted order via its saved transaction hash and recover originals without paying twice. | [Restart test](tests/e2e/payment-recovery.spec.ts) · [Recovery procedure](docs/acceptance/gate-a-recovery.md) |

## Trust and limits

- **Stellar Testnet only.** One operator controls the demo wallets and both governance keys. The checkout and proof integration have no independent security audit.
- The demo kit supplies example trust inputs. Obtain the policy, validators and client brief independently for a real review. Signatures demonstrate key control. Copyright ownership, undisclosed samples and legal clearance need separate review.
- PLONK uses a public universal setup. Its trust assumptions and the independent review needed before handling real value are documented in [key governance](docs/operations/plonk.md).

[Full Orbit submission](DORAHACKS.md) · [Threat model](docs/threats.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [Bundled notices](demo/notices.zip)
