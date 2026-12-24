# StemProof v1 data model

> Historical v1 model. Current hosted catalog, review, sync and permission storage is described in the [Marketplace data model](../marketplace-platform/data-model.md) and [workspace service guide](../../apps/workspace-service/README.md).

[Plan](plan.md) · [Signing and checkout](contracts/checkout.md) · [Media](contracts/media.md) · [Review](contracts/review.md) · [Collection](contracts/receipts.md)

## Who retains what

| Record | Owner and persistence | Key and relationships |
|---|---|---|
| Client brief | Reviewer, separate JSON file | Campaign ID, expected recipient, use and use date. Reusable across editions. |
| Trust policy | Reviewer, separate dated JSON plus validator TOML | Policy ID and digest. One network epoch and checkout. Many recognized signers. |
| Source | Studio, Dexie blob or explicitly selected local file | Mono PCM digest. May appear in many purchases, once per purchase. |
| Preliminary quote | Musician and producer, [private quote](contracts/checkout.md#preliminary-quote-file) | Order ID + slot + item digest. Verified quote signature, no payment authority. |
| Grant | Contributor and studio, private order file | Order + slot. One contributor, one source, one destination, one price and one private agreement. |
| Purchase | Studio, Dexie plus portable private recovery export | Network + checkout + payer + random order ID. Exactly three grants in drums, bass, keys order. |
| Settlement marker | Checkout, persistent storage | Payer + order ID within this deployment. One ordered digest and ledger sequence. |
| Attempt | Studio, durable journal | Network epoch + transaction hash. Many failed attempts allowed, at most one successful settlement per order. Portable [recovery snapshots](contracts/receipts.md#private-recovery-file) never establish a status on import. |
| Collection job | Receipt service, SQLite on a persistent volume | Network epoch + transaction hash. No client names, keys, terms or stems. |
| Receipt | Studio, verified locally before use | One successful invocation bound to one order digest. Shared unchanged by editions. |
| Edition | Editor, private file | Editor-signed edition digest. One purchase, one recipe and one master. Many editions per purchase. |
| Production package | Authorized recipient, WAV or paired WAV and backup | One edition with all three sources, signed grants and receipt. |
| Report | Reviewer, local JSON/PDF plus original agreement files | One verification run against a specific policy and expected brief. Never reused as proof. |

## Invariants

- **Identity.** Treat display names as labels. Compare campaign and recipient IDs byte for byte. A role-specific trusted key identifies a participant only within the supplied policy. Independently confirm musician, payout address and editor bindings before paying. Require three distinct contributor identities, signing keys, destinations and recordings.
- **Terms.** Each contributor approves the campaign, recipient, editor, permitted use, edits, source handoff, listening distribution, use period and exact original agreement bytes. Project fields must agree across grants. Apply the [delivery matrix](contracts/media.md#delivery-rules). If any contributor denies recuts, all three salted terms must contain the same approved initial recipe. Verify exact bytes even for an editor-signed original. Otherwise all three initial commitments must be null. A marked ambiguity prevents automatic approval.
- **Amounts.** Use integer stroops in Rust and BigInt in TypeScript. Transport large integers as canonical decimal strings. Check sums and ranges before converting. Fees belong to attempts and never count toward the three payouts.
- **Time.** Use unsigned UTC Unix seconds. The authenticated ledger close time determines acceptance. The brief's requested use time determines later permission. Keep both distinct from the report generation time and policy date.
- **Editions.** Each recipe selects source ranges inside the original files. A recut retains the original receipt, terms and purchase time. A new recipe or master requires another editor signature. Keep the old file intact. No chain of previous files is required.
- **Privacy.** Treat the WAV, backup, recovery files, agreements and detailed report as sensitive. They are portable plaintext. Deliver privately. Permission checks control export and verification and cannot prevent copying once shared. Drop keys from application state on lock. Never include secrets in logs, snapshots, fixtures or telemetry.

## Transitions

| From | Evidence or action | To |
|---|---|---|
| Draft | Validate three signed quotes, common terms and any fixed arrangement. All musicians review the same frozen order | Collecting signatures |
| Collecting signatures | Three matching valid signatures and a current payer review | Ready for approval |
| Ready for approval | Simulation rejects the order | Unsent, show failure with no network fee |
| Ready for approval | Wallet signs the reviewed transaction, signed envelope and bounds durably saved | Signed, awaiting collection registration |
| Signed, awaiting collection registration | Missing or lost registration acknowledgement | Remain unsent and recheck the same job |
| Signed, awaiting collection registration | Durable registration, approval and lock still current, write send_started before one broadcast | Pending confirmation |
| Signed, awaiting collection registration | Approval expired, cancelled or recovered after restart | Reconcile before any resume or renewed approval |
| Pending confirmation | Dropped response, timeout or ambiguous RPC status | Reconciling, approval disabled |
| Pending confirmation or reconciling | Successful result bound to expected call | Paid, collecting evidence |
| Pending confirmation or reconciling | Conclusive failure or expired transaction with settlement excluded across all attempts | Failed, retry eligible |
| Failed | Revalidate unchanged grants and simulate again | Ready for approval |
| Paid, collecting evidence | Missing archive, unavailable service or invalid proof | Stay paid, identify problem and allow recollection |
| Paid, collecting evidence | Complete local settlement check passes | Ready offline |
| Ready offline | Authorized editor signs a permitted recipe | New edition, purchase unchanged |

Use the [collection rules](contracts/receipts.md#before-and-after-broadcast) for crash boundaries. A registered job alone establishes neither submission nor payment. An unsent simulation failure returns to review after correction. Wallet cancellation before signing leaves approval available. Reject a late or changed wallet response. Never delete pending history when revising a draft. Changing a signed field invalidates all signatures. Issue a new ID for a revised purchase only after resolving any pending attempt. Reopening a settled order retrieves the prior outcome. Archive loss cannot turn a paid order back into an unpaid order.

## Verification semantics

Every result carries a check, a status (`pass`, `fail` or `unknown`), a stable reason code, a target and human-readable detail. Failure requires contradictory evidence or a structural violation. Missing evidence or unsupported rules leave the relevant claim unknown. Preserve all independently computable results. No overall pass is possible with any failure, unknown, missing prerequisite or malformed package. The [review contract](contracts/review.md) defines examples and reporting behavior.
