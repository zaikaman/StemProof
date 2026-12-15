# Connected boundaries

These requirements extend the existing [checkout](../../verify-music-licenses/contracts/checkout.md), [receipts](../../verify-music-licenses/contracts/receipts.md), [media](../../verify-music-licenses/contracts/media.md) and [review](../../verify-music-licenses/contracts/review.md) contracts. Pin concrete API schemas and migrations before implementation.

| Record | Binding and lifecycle | Reject or recover |
|---|---|---|
| Enrollment | Distinct proofs of account, signing key and testnet payout control. One-use challenge scoped to purpose, subject, network and expiry. Dated, signed policy rooted outside the WAV. | Reuse, wrong network, unapproved authority, stale or replaced binding. Preserve historical status at signing time. |
| Workspace | Tenant, project, membership and role checked per operation. Sessions confer no signing rights. Encrypted immutable revisions with expected parent and stable operation ID. | Cross-tenant access, revoked grants, conflicts and stale local writes. Return a recoverable conflict without overwriting. |
| Invitation | Single recipient, project, role, purpose, expiry and one-time redemption. A replacement cancels its predecessor. | No bearer tokens in logs. Recheck scope on redemption and every download. |
| Offer | Independent brief, recording digest, roster selection, terms, revision and order. Only validated signed responses advance the round. | Stale responses and changed terms require renewed approval. Names alone establish no identity. |
| Settlement | Payer, network, contract and order bind the journal. Submission, observed settlement and independently verified proof are separate states. | Reconcile uncertainty before retry. An unavailable collector cannot certify a payment. |
| Delivery | Recipient, edition, allowed artifacts, expiry, revocation and access history. Keep the brief and authenticated trust sources independent of the producer. | Deny restricted source exposure including embedded data. Revocation covers future hosted access only. |

Store minimal metadata. Reuse encrypted object transfers for sensitive content. The service must not decrypt private recordings or sign on behalf of participants. Specify retry, retention, disposal and authorization per endpoint in T008.
