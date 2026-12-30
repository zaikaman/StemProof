# StemProof | Which mix can you send?

[Play the demo](https://stemproof.vercel.app/#listen) · [Video demo](https://www.youtube.com/watch?v=44S3AZdOjFk) · [Public source and setup](https://github.com/zaikaman/StemProof#how-to-run) · [Stellar Testnet checkout](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD)

A client asks for the Winter ad. The editor finds two identical 15-second mixes. Both were paid for. Sending the Spring copy would deliver the right sound under the wrong license.

**StemProof lets an editor verify a music license from the delivered WAV, offline.** Musicians sign the terms for their recordings. A producer mixes the stems and pays every musician in one atomic Soroban checkout. The editor supplies the client’s brief and gets separate findings for audio, signatures, campaign rights and payment.

## Try it without a wallet

Open [the two masters](https://stemproof.vercel.app/#listen) in Chromium. Or run a 5-second zero-clone check with Node.js 22+ to verify both `checkout_v4` purchases and all three Testnet XLM payouts directly on Stellar Horizon:

```sh
node --input-type=module -e "const c='000000120000000172c8f5cdbcaa1e3bd26d625443dd81685aa7a71e1323375c93443cda74a38743',m='0000000f0000000b636865636b6f75745f763400',want=['2.0000000 GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4','3.0000000 GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM','4.0000000 GDSCA46T5JPP5FFALEIUMDTSG4WCX7RH6U2YZ3JWGTQT3DL27VSTN6VB']; const rows=await Promise.all([['Spring (Master A)','00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690'],['Winter (Master B)','ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f']].map(async([name,h])=>{const r=await fetch('https://horizon-testnet.stellar.org/transactions/'+h+'/operations',{signal:AbortSignal.timeout(10000)}); if(!r.ok) throw Error(name+' HTTP '+r.status); const op=(await r.json())._embedded.records[0],p=i=>Buffer.from(op.parameters[i].value,'base64').toString('hex'); const pay=op.asset_balance_changes.filter(x=>x.type==='transfer'&&x.asset_type==='native').map(x=>x.amount+' '+x.to).sort(); if(!op.transaction_successful||p(0)!==c||p(1)!==m||pay.join()!==want.join()) throw Error(name+' mismatch'); return name+' OK | checkout_v4 | '+op.created_at+' | '+pay.map(s=>Number(s.split(' ')[0])+' XLM -> '+s.split(' ')[1].slice(0,8)).join(', ')})); console.log(rows.join(String.fromCharCode(10)))"
```

To run the full player locally, clone [the repository](https://github.com/zaikaman/StemProof) and run `pnpm demo` with Node.js 22.18+ and pnpm 10.22.0. The demo needs no install, credentials or environment variables; on first run, `demo.mjs` fetches `browser.json.gz` from the GitHub Release (or `STEMPROOF_DEMO_URL`) and verifies its SHA-256 against `demo/SHA256SUMS`.

1. Play A and switch to B mid-song. Open **View receipt**. One checkout paid three musicians **2 + 3 + 4 Testnet XLM**.
2. Select **Check both licenses**. Master A passes for Spring. B fails with `CAMPAIGN_MISMATCH`.
3. Choose **Try another campaign → Northstar Winter**. Now B passes. Both payments remain valid. Download the matching PDF for the client.
4. Change one sample in B. Audio fails while the payment still passes. Restore B. Use **Review offline** to [repeat the comparison disconnected](https://github.com/zaikaman/StemProof/blob/main/docs/demo/rehearsal.md).

The player replays real project-controlled Stellar Testnet purchases from 29 December 2026. It never asks the judge to sign or spend.

To trigger a **live** transaction without a wallet while online, open [the hosted demo](https://stemproof.vercel.app/#listen) and select **Run fresh Testnet check** on the **Listen** screen before comparing (`pnpm demo` keeps external requests blocked for offline replay). It funds a disposable in-memory keypair via Friendbot, submits a fresh three-payout `checkout_v4` order, and verifies the confirmed ledger and transfers (60-second cooldown; Testnet XLM only; key discarded after signing).

## Why Stellar matters

An explorer can show three transfers. An audio fingerprint can identify the same mix. Neither answers the editor’s question about Winter. StemProof connects signed recording permissions to the order, certified Stellar execution and signed edit recipe. A shared Rust verifier checks the result in the browser, CLI and developer SDK.

That distinction matters again when the client orders a shorter ad. The [six-second Spring cut](https://github.com/zaikaman/StemProof/blob/main/docs/guides/commercial-editions.md) reuses the authorized purchase. Approve just that cut in the delivery brief and the full-length master stops qualifying, even though both versions share the same payment.

**CI and post-house integration.** Install the pinned [`v1.0.0` release tarball](https://github.com/zaikaman/StemProof/releases/tag/v1.0.0) (no npm account required) for the offline `stemproof-verify` CLI and copy-paste GitHub Action gate: [docs/INTEGRATE.md](https://github.com/zaikaman/StemProof/blob/main/docs/INTEGRATE.md).

**Real-stem benchmark.** An operator-run [CC0 benchmark](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/real-stems-benchmark.md) tests 12 third-party CC0 recordings, 104 unsettled CC0 + 25 historical Testnet matrix rows (exact CLI/WASM parity), and offline Chromium batch checks (12.9–16.6 files/s), showing that re-encoding strips embedded `stpf` chunks unless the `.stpf` sidecar travels alongside the WAV.

## Market fit

Target buyer: **post-production houses, boutique ad agencies and editors** shipping multi-cut campaigns into broadcaster, E&O and platform intake gates. Public rules and court records show why a payment receipt alone does not clear a delivery (full table and boundaries: [README#market-fit](https://github.com/zaikaman/StemProof#market-fit)):

- **Statutory exposure & separate rights:** [17 U.S.C. § 504(c)](https://www.law.cornell.edu/uscode/text/17/504) allows USD 750–30,000 per work (up to USD 150,000 if willful; registration rules under [§ 412](https://www.law.cornell.edu/uscode/text/17/412)). [U.S. Copyright Office Circular 56A](https://www.copyright.gov/circs/circ56a.pdf) separates composition and sound-recording copyrights.
- **Documented clearance-scope errors:** In [*Beastie Boys v. Monster Energy Co.*](https://digitalcommons.law.scu.edu/historical/552) (No. 1:12-cv-06065, S.D.N.Y. 2013 record; `66 F. Supp. 3d 424`, 2014), an intermediary remix lacked commercial promo rights (USD 1.7M verdict: USD 1.2M willful copyright, USD 500K Lanham Act). In [*UMG Recordings, Inc. v. Vital Pharmaceuticals, Inc.*](https://www.govinfo.gov/app/details/USCOURTS-flsd-0_21-cv-60914) (No. 0:21-cv-60914, S.D. Fla.), platform music terms did not clear brand promo videos (partial summary judgment July 2022; subsequent Chapter 11 bankruptcy).
- **Dispute & ad-monitoring workflow:** [YouTube Help](https://support.google.com/youtube/answer/2797454?hl=en) states *"YouTube doesn’t know what content was properly licensed"* (30-day claimant response window). [ASCAP](https://www.ascap.com/help/royalties-and-payment/cue-sheets) uses [RapidCue](https://www.rapidcue.com/) cue sheets for 5+ minute infomercials; shorter commercials rely on third-party monitoring (MediaRadar, formerly Vivvix) and quarterly [Advertisement Claims](https://www.ascap.com/help/royalties-and-payment/payment/musicinadvertisements).
- **Broadcaster E&O & cue-sheet gate:** [CBC Business & Rights](https://www.cbc.ca/businessandrights/production-information/business-basics) requires *"third-party clearances (including music clearances)"*, *"errors and omissions insurance"* and a music cue sheet for collective societies.

**Wedge boundary:** StemProof inserts an offline pre-delivery gate (`stemproof-verify`, standalone HTML verifier, PDF/JSON reports, Studio JSON cue sheet) before client handoff or upload. It does not prove copyright ownership, clear undisclosed samples, issue E&O coverage, file PRO claims, clear Content ID automatically, or make adoption or time-saved claims.

## Stellar 2026 features

**Private licensing.** A musician can prove a confidential payment meets a signed minimum and the requested edits and timing fit the agreement. Two single-recording purchases combine ERC-7984 transfers with PLONK campaign proofs. In [Developers](https://stemproof.vercel.app/#developers), click **Matching brief** and **Wrong brief**. The same redacted receipt passes once and fails once. The three-musician WAV comparison uses separate public XLM purchases.

**Eight interactive checks.** The same panel also demonstrates hybrid Ed25519 and ML-DSA-44 grants, USDC treasury routing, delegated purchase verification and three outcomes for confidential payment openings. [Expected results](https://github.com/zaikaman/StemProof#eight-interactive-checks).

**Additional workflows.** The [feature guide](https://github.com/zaikaman/StemProof#stellar-2026-features) links to passkey account limits, x402 delegated buying, local CLAP reference matching, interrupted checkout recovery and governed upgrade rehearsals. These have separate tests and examples. The four transactions below demonstrate the public and private licensing paths.

## Verify on Stellar Testnet

Checkout contract · [CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD)

| Evidence | Stellar Expert | What to compare |
| --- | --- | --- |
| Master A · Spring | [00dbcf3bd172…](https://stellar.expert/explorer/testnet/tx/00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690) | [Three destinations and amounts](https://github.com/zaikaman/StemProof/blob/main/docs/release/spring-trace.md) |
| Master B · Winter | [ad4adb5b3cc0…](https://stellar.expert/explorer/testnet/tx/ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f) | Same audio samples, separate order |
| Spring private license | [e138aa30a819…](https://stellar.expert/explorer/testnet/tx/e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805) | [PLONK receipt and brief](https://github.com/zaikaman/StemProof/blob/main/docs/acceptance/zk-compliance.md) |
| Winter private license | [a43e9fa10def…](https://stellar.expert/explorer/testnet/tx/a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9) | A second payment and a different commitment |

Run `pnpm verify:testnet --hosted` for read-only checks of the deployed code, registered key, seven transactions and hosted services. [Full hashes and fees](https://github.com/zaikaman/StemProof/blob/main/docs/release/transactions.md) · [Build and test instructions](https://github.com/zaikaman/StemProof/blob/main/docs/release/testing.md) · [CI](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) · [Attest Contracts](https://github.com/zaikaman/StemProof/actions/workflows/attest-contracts.yml)

Verify the deployed contract bytecode against GitHub-signed build provenance (once `Attest Contracts` runs on `main`; [SEP-55 upgrade status](https://github.com/zaikaman/StemProof/blob/main/docs/release/deployments.md#verified-build-provenance)):

```sh
stellar contract fetch --id CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD --network testnet --out-file cbzmr5on.wasm
gh attestation verify cbzmr5on.wasm --repo zaikaman/StemProof
```

## Scope and trust

Testnet only. One operator controls the rehearsal accounts and both governance keys. The Winter proof witness is deliberately public test data. PLONK uses a public universal setup. The integration has no independent security audit. For a real delivery, obtain the client brief, policy and validator list independently. The report checks evidence against those inputs. Copyright ownership and undisclosed samples still require separate review.
