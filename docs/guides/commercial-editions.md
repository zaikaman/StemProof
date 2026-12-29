# Deliver a specific commercial edition

A client can have the right campaign license and still receive the wrong cut. A 15-second master and its six-second bumper can share a purchase. Each has its own edit recipe, audio, signature and edition digest.

In **Studio -> Licensed export -> Create a commercial edition**, audition an edit before choosing **Sign and verify edition**.

| Edition | What Studio changes |
| --- | --- |
| 30, 15 or 6 seconds | Selects a window that fits inside the master |
| Instrumental | Mutes recordings you identify as vocals |
| Clean version | Silences selected recordings over a chosen interval |
| Voiceover bed | Halves channel gains |
| Alternate ending | Fades clips in the final two seconds of the master |

Every recording must permit recuts. Studio also checks the individual trims, offsets, gain changes, fades, mutes, repeats and pan changes. A permitted edition reuses the original purchase. A blocked edit requires a different edit or new terms and checkout. Listen across the boundaries. The controls cannot detect lyrics or extract a vocal from a mixed recording.

## Rehearse the delivery matrix offline

1. In **Verify**, load [Spring's brief](../../fixtures/orbit/briefs/a.json), the [policy](../../fixtures/orbit/trust/policy.json) and [validators](../../fixtures/trust/validators.toml). Open **Check a folder of masters** and select `fixtures/orbit/masters/a.wav` and `fixtures/orbit/masters/recut.wav`. Both pass for Spring.
2. Acting as the client, open **Choose editions for delivery**. Exclude the full master. Name the recut **Bumper**, require six seconds and choose **Approve for delivery**. Download `delivery-brief.json`.
3. Load that file as the new brief. The full master is now excluded. The bumper qualifies. Both still show the same valid payment. Rename either file and repeat.
4. Use **Open result** for details or **Export combined report (JSON)** for the whole folder. For separate evidence files, use matching WAV and `.stpf` names for automatic pairing or **Attach evidence** to select a backup manually.

The [brief format](../../crates/verification/src/brief.rs) supports a campaign alone (`stemproof/brief/1`) or 1-64 named editions (`stemproof/brief/2`). Each edition pins a digest, frame count at 48 kHz and approval state. Only `approved` can pass. `changesRequested` fails. `pending` and `currentRequired` remain unresolved offline.

**The delivery brief is an unsigned client instruction.** Confirm it through an independent channel. Anyone can create a different brief that asks for a different cut.

## Share a client review

After **Render draft**, open **Client review** to share a 72-hour listening link. A reviewer can compare versions, comment at a timestamp and approve or request changes without a wallet. Open **Review inbox** to refresh activity and return to the relevant point in a mix. Draft approval applies to that listening copy.

For a verified export, choose a separate licensed link for 1, 3 or 7 days. Confirm the recipient may receive the originals and agreements. Each edition has its own history. Use **Check latest decision** before delivery. From **Decision history**, keep the signed JSON and the reading PDF. A [decision receipt](../acceptance/review-decisions.md) records what the service saw at that time. Names are self-reported and a later decision can supersede it.

Anyone holding a link can use it until expiry or revocation. Revoking access cannot recall downloaded copies. In **Delivery -> Verify this edition**, choose **Use my own brief** and compare **View input identifiers** with trusted copies of the policy and validators.

## What to keep and who should receive it

| File | Purpose and handling |
| --- | --- |
| Listening WAV | Playback and authorized distribution. Keep its matching evidence for verification. |
| Private `.stpf` or delivery ZIP | Contains original recordings and agreements. Share only with authorized reviewers. The guided demo's private WAVs embed evidence directly. |
| `brief.json` or `delivery-brief.json` | The client supplies the intended campaign, recipient, use time and optional edition requirements separately. |
| `policy.json` and `validators.toml`, or `.spteam` | The reviewer chooses trusted signers, deployment and validator settings. Match the purchase's network and ledger range. |
| PDF and JSON findings | Save a readable record and machine-readable results. Reports can expose identifiers, payment details and private terms. Retain the source evidence for a fresh check. |

## Manage several cuts for one client

Open **Campaigns -> New campaign**, import the brief, record a budget and start a mix for each cut. Compare campaign and recipient IDs under **Rights** when titles overlap. **Music** totals settled external transfers for this wallet, excluding network fees. **Deliverables** separates drafts and editions so a recut does not count as another purchase.

Refresh **Reviews** before relying on a decision. **Export evidence** collects purchase data, available settlement proofs and loaded decision receipts. Download each WAV and private backup separately. Budget, requirements and activity belong to the workspace. A download request in that history cannot establish client receipt.

## Return to a project

Use **Mix projects -> Save version** before a major change. Compare the arrangement and brief side by side. **Restore** replaces the working draft. **Duplicate** starts an independent copy without payment rights. **Projects** finds saved work and **Library** finds purchases for the paying wallet.

- **Drafts.** Guests save locally in IndexedDB. A portable `.spmix` is unencrypted and can include local audio and catalog previews. Back up before clearing storage or removing unused recordings.
- **Wallet sync.** Signing the account challenge opens the wallet workspace. Choose whether to copy guest work. Wait for **Saved to account** before switching devices with the same external wallet. If devices diverge, review which workspace to keep. The service manages the encryption keys and can read synced work. The browser keeps a readable cache.
- **Orders.** Save an encrypted `.sporder` from checkout or **Library -> Backups and recovery**. Keep the passphrase separately. Restoring requires the paying wallet, available originals and settlement evidence. A backup cannot restore the wallet key. The built-in Testnet wallet stays in its browser profile.
- **Editions.** Retain each signed WAV and sidecar pair. A purchase backup alone cannot restore every locally saved edit recipe and signature.

See the [multitrack continuity rehearsal](../acceptance/multitrack-continuity.md) and [workspace sync design](../../apps/workspace-service/README.md#encrypted-studio-sync).
