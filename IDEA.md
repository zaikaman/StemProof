# StemProof

> Original project proposal. It describes the initial scope and schedule, not the current product or release status. See the [current README](README.md) and [Marketplace rehearsal](specs/marketplace-platform/quickstart.md) for the implemented product and run steps.

**A producer pays three musicians in one Stellar transaction and delivers a playable WAV that a client can verify offline.** The client can check which recordings went into the mix, what each contributor signed, and whether each agreed payment succeeded.

**Decision — Build for Stellar Hacks: Full Orbit.** Spend the first 48 hours proving the offline receipt works. The target is a solo build in 15 days with less than $20 of personal funds. This document describes the proposed product. The end-to-end flow still needs to be demonstrated.

## The first customer

A small studio commissions drums, bass and keys for a coffee company's 15-second ad. The editor receives the master. Two weeks later, the client asks for a six-second cut and evidence that all three recordings are licensed for this campaign.

Today the editor might search project folders, emails and receipts, then ask the producer which versions of the recordings were used. With StemProof, the editor opens one file, checks the campaign, and exports the agreements and payment details. An authorized editor can make the shorter cut under the same grants.

Start with studios that already know their collaborators. Each musician quotes a fixed fee and receives it directly. The studio gets a reusable production record on its first project. A public catalog and recurring royalties are outside the hackathon scope.

[LANDR](https://support.landr.com/hc/en-us/articles/43919131462295-My-release-Contains-Samples-What-proof-of-rights-should-I-provide) and [SoundCloud](https://help.soundcloud.com/hc/en-us/articles/39687296360091-Verify-your-Rights-for-Monetization-Distribution) already request supporting documentation. Whether studios will adopt Stellar checkout and whether a distributor will accept the exported report remain open questions.

## The demo that decides the project

**Give the judge two WAVs that sound identical. Both have authentic signatures and successful payments. Only one covers the campaign the judge selects.**

Make two genuine purchases of the same recordings for different projects. Keep the audio identical. Give the verifier the expected campaign from an independent client brief. The second file should identify the exact scope mismatch while its audio and payment checks still pass. This shows why a valid transaction alone cannot answer the client's question.

| Time | What the judge sees and hears |
|---|---|
| 0–15s | Bring in three original, professionally mixed parts one at a time. Each waveform shows the musician, terms and price. |
| 15–30s | Press **License & pay** once. Show three confirmed 2 XLM transfers, including the first payment to a fresh musician account. |
| 30–45s | Show the new receipt collecting archive evidence. Open a clearly dated, completed purchase and export its WAV. |
| 45–65s | Disconnect a second computer. Play the WAV in a normal player, then drop it into the independent verifier. Rebuild the mix and inspect all three payments. |
| 65–80s | Compare the identical recordings against the client's campaign. Open the mismatch and show the signed term responsible. |
| 80–90s | Export the client's evidence report. Leave the judge both files and the offline verifier to try independently. |

Make the audio excellent. Use one studio screen with three real waveforms, mute, gain, start time and trim. Drive payment feedback from confirmed network results. Give the verifier its own entry point that works without login, a running backend or a network connection.

## What ships

1. **Signed offers.** Each contributor signs a versioned grant covering the recording hash, project, authorized editing key, permitted edits and source handoff, terms hash, payout address, price, order ID, network, checkout contract and expiry. Use Ed25519 first. Include the readable agreements in the private package.
2. **Atomic checkout.** One Soroban call checks payer authorization, signatures, expiry, unique items and order reuse. It pays all three recipients through the native Stellar Asset Contract and commits to the ordered grants. A failed payout rolls back the entire purchase. Keep private names and agreement text off-chain.
3. **Reproducible mix.** Use a small Rust renderer compiled to WebAssembly. Start with three 48 kHz mono PCM sources, integer gains, sample offsets and explicit rounding and clipping. The editor signs each arrangement and its master hash. A permitted recut gets a fresh signature and reuses the purchase evidence.
4. **Portable delivery.** Put standard stereo PCM in the WAV audio chunk. Store the versioned manifest, authorized sources, grants, signatures and Stellar proof in a separate bounded RIFF chunk. Export a clean listening copy for public use and a separate evidence backup for editors that strip metadata. Only include raw stems when every grant permits that handoff.
5. **Independent review.** Show separate results for audio reconstruction, signer recognition, agreement signatures, campaign scope and settlement. Export a human-readable PDF with the original agreements available alongside it. The report lists the project, contributors, permissions, amounts, transaction reference and any failed or unknown checks.

### What the verifier can establish

The recipient supplies the expected project and trusted artist keys independently. Check the signed project identifiers and explicit permissions. Leave ambiguous legal wording for human review. An unknown key stays unknown. A signature cannot establish copyright ownership or reveal an uncleared sample inside a source recording.

Re-render the declared arrangement and compare its PCM with the delivered master. This establishes that the supplied sources and recipe reproduce the recording. The payment dates the purchase. Later edits carry their own editor signatures.

## The Stellar integration

Use [Externalize](https://github.com/Externalize-Labs/externalize) and [exnode](https://github.com/Externalize-Labs/externalize-node) for the portable settlement proof. Pin a reviewed revision with the [v0.3.0 header verification fix](https://github.com/Externalize-Labs/externalize/blob/main/CHANGELOG.md) and bundle format v2. Credit the dependencies and preserve their license notices. The repository includes a [Protocol 30 mainnet fixture](https://github.com/Externalize-Labs/externalize/blob/main/crates/externalize-core/tests/protocol30.rs).

- **At purchase**, save the transaction envelope, hash and RPC result metadata immediately. Show **Paid → Collecting evidence → Ready offline**. Archive publication can take several minutes. Resume collection after interruption without charging again.
- **At verification**, use a dated validator trust policy, network, native asset contract and checkout ID pinned outside the WAV. Verify the successful invocation and committed events. Match the grant digest, buyer, asset and exact transfers to the signed order. Reject a genuine receipt borrowed from another order.
- **For onboarding**, use [Protocol 26 account creation](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md). A qualifying native XLM payment can fund a new musician account. The musician controls the key. Show account creation live and keep the offline claim limited to the proven transfer.
- **If time permits**, add [Protocol 30 ML-DSA signatures](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md) alongside Ed25519 on contributor grants. Measure all three grants together before committing to this feature.

[SoundStake](https://github.com/rtomas/soundstake) already records music licenses on Stellar. [C2PA](https://spec.c2pa.org/specifications/specifications/2.4/music/guidance_applying_content_credential_music_assets.html) covers music provenance. StemProof's contribution is the offline check that connects the exact rendered mix to the right project, signed permissions and actual payments.

## First 48 hours

| When | Pass condition |
|---|---|
| Hours 0–8 | Verify an existing mainnet invocation bundle offline. Inspect the authenticated event data and reject a changed event. |
| Hours 8–24 | Pay three testnet recipients in one call. Force the last transfer to fail and confirm no recipient was paid and the order can be retried. |
| Hours 24–36 | Assemble evidence for our own checkout. On a disconnected machine, match all three transfers and the order digest. Reject a substituted receipt. |
| Hours 36–48 | Package a short mix. Confirm playback in two independent players, identical reconstruction, detection of one changed audio sample and rejection of the wrong project. |

**Original go/no-go rule.** Continue when another computer can verify a real payment against the signed order offline. If Soroban event verification fails, try a single classic Stellar transaction with explicit payment operations and a memo hash binding the grants. Verify the transaction body and successful result. This fallback plan was superseded by the implemented product described in the current [README](README.md).

## Delivery plan

| Days | Deliverable |
|---|---|
| 1–2 | Prove the receipt and WAV flow. |
| 3–6 | Finish checkout, signed grants, receipt collection and offline verification. |
| 7–10 | Finish the studio, original audio, licensed recuts, WAV export and client report. |
| 11–12 | Check malformed files and failed payments, and record small mainnet purchases. |
| 13–15 | Verify a clean clone, publish the evidence, record the demo and submit early. |

**Market-fit check.** Switch the independent client brief offline. Confirm that the other WAV passes, both payments remain valid and the report identifies the campaign conflict.

**Budget.** Plan for 40 XLM including 18 XLM for three rounds of payouts, 1 XLM for the payer reserve, 15 XLM for deployment and fees, and 6 XLM of contingency. Check the live exchange rate, acquisition fees and simulated transaction costs against the $20 ceiling. Disclose team-controlled recipients. Use testnet for repeated judge runs.

**Submission.** The scored window opens 2026-12-14 23:00+07:00 (2026-12-14T16:00:00Z) and closes December 30 at 03:00. Target submission December 28. Include a public repository, one-command demo, contract IDs, transaction hashes, offline verifier, example WAVs, documented trust assumptions, dependency credits and a 90-second video. The official countdown governs.

[Full Orbit rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) · [Ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) · [Resources](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources) · [Current product and demo](README.md)
