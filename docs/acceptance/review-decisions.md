# Review decisions and delivery rehearsal

## Controlled Testnet purchase

On 20 December 2026 one operator used project-controlled Testnet keys and a disposable catalog. The Quick mix rehearsal published three two-minute recordings. A single [Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/a2b9906d0ccfddd218bf2c909eb6f67af69a22b184bde63de0e6a1a106cdfd11) settled at ledger **6346086** on checkout **CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ**. Test XLM has no cash value.

| Recording | Payee | Stroops |
| --- | --- | ---: |
| Tight Kit | GABFKLUOACNTKUVP5QKQD6IU6FZRQCYBUQNEMBMKFPUJVCY2PYA22H3A | 20000000 |
| Warm Sub | GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM | 30000000 |
| Rhodes Pulse | GD2S77FK4PCSCHRAYFZ5GA7DMF3LZ37CEM34TYKHKVYMJNECUQYRDQCY | 40000000 |

The operator compared each balance change, catalog payout, order ID and ledger. A separate reconciliation loaded the same transaction into a disposable catalog and checked the dashboard CSV export for each payee. CSV time is the catalog recording time. Re-importing a historical purchase records it at a different time. Do not resubmit this transaction.

After archive collection, the downloaded 57,741,368-byte private WAV passed in Chromium and the CLI. Changing only the campaign ID failed eligibility with settlement still passing. The service receipt for the audition was checked separately against the exact listening copy. The operator harness used Web Crypto and a disposable service key. The browser review tests separately exercise in-page signing. These were controlled exercises without an independent identity check or outside client.

## Judge walkthrough

1. Run `pnpm demo -Check -Port 5307` to check the build, then `pnpm demo` to explore. This route replays historical evidence without submitting a payment. Follow the README comparison with both masters, disconnect and exchange the independently selected briefs. Inspect the settlement finding separately.
2. For hosted reviews, follow the [operator setup](../operations/full-orbit-trust.md#decision-signing-and-rotation). In Quick mix save two versions, share both and attach the verified purchase to V2. Leave preview export off to demonstrate receipt-only sharing. Enable it on a second link to allow saving the approved WAV. Multitrack uses the licensed master on a licensed link. Authorize delivery only to a permitted recipient.
3. Request changes on V1. Approve V1 and inspect the mismatch lock. Approve V2, open Decision history and save the JSON, PDF and allowed preview. A later change request remains in history and supersedes the prior status. Producer review activity exposes the same receipts. Link expiry prevents new downloads. Keep the JSON because the PDF is a reading copy.
4. Open `dist/verifier.html` offline. Choose **Check a review decision offline**. Load the saved JSON, independently obtained service keys and exact preview. Compare with `dist/stemproof.exe decision decision.json --keys service-keys.json --audio preview.wav`. Remove the preview, substitute another WAV and edit a copy of the note. Expect unknown audio, failed audio and failed signatures respectively. The receipt cannot establish that its decision is still current.
5. Load the licensed WAV separately with independent policy, validators and brief. A listening WAV may need its matching private backup. Check each result or open individual batch rows. Export the client summary with transaction sharing off. Compare with the producer summary in Library using the paying wallet. An order without an exported edition is marked with an order reference. Missing credits and unverified approval stay unknown.
6. Open Projects, archive a mix, wait for **Saved to account** and restore it from Archived after reopening the wallet. Check the original audio and saved versions. Change gain and undo, then compare the purchased edition. Guest projects stay on this device. Archive retains storage.
7. In the musician dashboard choose a catalog, filter by recording and recorded UTC date, inspect monthly payouts and export CSV. Check listing expiry before revising terms. Follow an ownership submission in My reports. Use a separate designated operator wallet to close the case. Confirm the reporter sees the resolution without the internal note.

## Local acceptance coverage

The offline verifier and CLI agreed on the saved Testnet receipt in five cases. With both files and the independently supplied test public key, both signatures and the preview matched. With no preview, audio was unknown. With no service key, service trust was unknown. Another WAV failed only the audio match. Editing the note failed both signatures while the audio still matched. The separate license result stays unchecked in the decision command.

The workspace rehearsal provisioned two empty Chromium profiles with the same disposable wallet. The first archived a Quick mix. The second restored it, and the first downloaded it again with the original project ID. The test also exercised damaged storage, retry, offline multitrack rendering, reconnect and an unrelated wallet. The guest test archived the only project, reloaded offline and recovered its gain edit.

The offline approval panel was checked at 1440, 768, 390 and 320 pixels in both themes. This is partial visual coverage. The complete device, input and error-state matrix remains a release check. Local checks used a separate source snapshot with frozen dependencies on Windows. Verify a clean checkout and the hosted workflow on the submitted revision before release.

## Release safeguards

The historical demo and payment checks work without hosted signing. Retain the prior verified build until hosted CI passes. If rollout fails, restore the previous application build and retain the additive database columns, signed records and old public keys. Do not delete issued receipts or rewrite past orders. Keep recordings, private terms, review URLs and credentials out of public evidence.

Working product evidence is the purchase and offline replay. The innovation check changes the brief while holding payment fixed. The client export and recovery steps demonstrate the delivery workflow. The replay, privacy, rollback and permission tests protect code quality. A wrong pass, export disclosure, bypassed lock or lost project blocks release.
