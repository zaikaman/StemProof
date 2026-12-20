# Multitrack continuity rehearsal

Run `pnpm demo -Check -Port 5344` from the prepared checkout. Run `pnpm exec playwright test mix-continuity.spec.ts multitrack-catalog.spec.ts client-review.spec.ts licensed-multitrack.spec.ts arrangement.spec.ts --workers=2` to exercise the browser against isolated fixtures. The service tests use disposable databases. Never use a production connection for rehearsals.

## What to demonstrate

| Judge criterion | Rehearsal | Risk to check |
| --- | --- | --- |
| Working product | Import a local WAV, repeat it, move pan during playback, save a named version, reload and reopen Multitrack. Download the project, create an empty mix and import the file. | Browser storage can be unavailable or evicted. Check the saved indicator and keep the private project file. |
| Innovation | Open the independent Spring brief and trusted settings in the offline verifier. Choose the two campaign WAVs and the stripped WAV in the folder checker. Change only the brief to Winter. | Eligibility switches between the two masters. Settlement still passes for both. The stripped copy alone supplies insufficient evidence. |
| Market fit | Run the [paired trial](../research/trial-plan.md) with independent participants. Capture time, errors, assistance, reversal and willingness. | The controlled rehearsal is excluded from the sample. Do not infer adoption from a faster automated run. |
| Code quality | Run the recovery, review and tamper suites. Check a wrong passphrase, wrong wallet, damaged project, duplicate import and a decision on another link's version. | Restoring private metadata never establishes payment. The final export requires independent verification against the ledger evidence. |

## Recovery on two devices

1. Use a recoverable Testnet wallet. Keep the wallet separate from the order backup. A browser-only session wallet is unsuitable for testing device migration.
2. At checkout enter a passphrase under **Download encrypted backup at checkout**. Save the `.sporder` file privately. It contains terms, arrangement, selection, brief and verification settings. A later export can include archived evidence. It does not contain the wallet key or original recordings.
3. In another profile connect the same wallet. Open **Library → Multitrack orders & recovery**, expand **Encrypted purchase recovery**, enter the passphrase and select the file.
4. Choose **Restore purchase**, then **Resume delivery**. Record the same transaction hash on both devices. No new payment should be requested. Access to each original and signing the edition are separate authorizations.
5. Verify the WAV with the matching private backup, independent campaign brief and separately trusted settings. If evidence or the originals cannot be retrieved, preserve the order file and transaction hash. Never pay again to fix a missing receipt.

This is a live rehearsal procedure. The automated recovery test uses an archived purchase, local test storage and generated catalog row IDs. It cannot establish current availability of originals on another device.

## Fade and delivery checks

1. Select a repeated clip. Open **Fades**, set 1.5 seconds in and 3 seconds out and play from the middle of the ramp. Check that the first clip stays unchanged. Save, reload and export. The browser render must match the native `arrange` command byte for byte.
2. A fade uses gain permission (bit 16). The recipe encodes a 22-byte clip with two appended big-endian frame counts whenever any fade is nonzero. This is arrangement version 3. Version 2 stays canonical for unfaded arrangements so archived signatures still verify. The linear endpoints are silent and the ramps must leave at least one full-level sample. The Rust renderer rounds the gain to Q16 and sums channels before clipping.
3. Create the licensed link only after the client is authorized to receive lossless originals and private terms. The review service rechecks the exact master, private sidecar, transaction, order, payer, recipe, policy, validators and campaign. It consumes the upload staging row atomically with link publication. Check that a changed WAV, a different brief or an unrelated wallet prevents publication.
4. Use the client link in a separate browser. Verify both files, download the private ZIP and check its contents. Keep the campaign brief and trusted settings independent. Revoke the link and confirm the preview, master and backup endpoints all return HTTP 410. The service records the last expired access at most once per minute, without an IP address or visitor identifier.

The automated licensed review uses the historical Testnet pair and the checked-in enrollment. A fresh unrelated wallet exercises rejection on the upload route. The successful replay starts after wallet authentication because the historical secret is unavailable. No new payment is submitted. The live catalog uses wallet-only recognition. The service accepts a nonempty Multitrack identity roster only for the exact archived enrollment.

## Operating the review service

Apply the additive marketplace schema before serving the updated routes. Each review decision is appended in the same SQL statement as the current status update. History begins when the updated service is in use. Anyone with an active private link can comment, reply, change a comment's resolution or submit a decision. Reviewer names are self-reported. Keep summaries private and revoke access when review ends.

Ownership reports require a signed wallet challenge bound to the listing and statement. The service stores one open report per wallet and listing in `recording_reports`. Limit access to authorized catalog operators. Review open reports in submission order. Check the source, public grant and ownership evidence before any action. Set `reviewed_at` after a review finishes. Recording a concern does not unlist a stem, notify a third party or determine ownership. An operator response process and retention schedule are still needed for public use.
