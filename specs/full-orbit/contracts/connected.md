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

## Wire contract

Existing /api/v1 stays available as documented below. The proposed /api/v2 operations are design commitments for later phases and are unavailable until implemented. Use same-origin HTTPS, verified HttpOnly sessions, no-store and JSON except for encrypted bytes. Reject wrong Origin on writes. GETs are read-only except the one-use OIDC flow. Use UUIDs for resource IDs, lowercase SHA-256 for digests and UTC times. Never include bearer secrets in logged paths.

### Current v1 compatibility

| Method and suffix | Input → successful response | Scope, retry and lifetime |
|---|---|---|
| GET capabilities | empty → {network,profile,checkout,collaboration} | Public, repeatable database readiness check, uncached |
| GET login, callback | empty then code,state and flow cookie → redirects | PKCE, nonce and verified email, ten-minute single-use flow. Restart on failure |
| POST logout | empty → {ok} | Delete caller session, repeat safe |
| GET me | empty → {id,email,guest,notifications,spaces[]} | Current member 12 h or guest 7 d, repeat safe |
| POST preferences, key | {notifications} or {key} → {ok} | Own identity, replace until changed, retry identical value |
| POST spaces | {id,name} → {id} | Member only, UUID deduplication. Confirm ownership via me |
| POST accept | {token} → {guest} | Once within 24 h. Member email match or legacy project bearer guest. Never retry blindly |
| GET spaces/{space}/overview | empty → {members,projects,activity,parcels,invitations} | Current membership, project and role filtered, repeat safe |
| POST project | {id,name,version} → {id} | Producer or admin, zero creates, conflict 409 requires reread |
| POST invite, cancel | {email,access,project} or {email} → {ok} | Admin, owner for admin grants. Replacement invalidates prior token. Check overview before retry |
| POST role, remove | {id,access} or {id} → {ok} | Owner assigns roles, admins remove lower roles. Refresh before retry |
| POST share | query id,project,recipient,key,kind plus ciphertext → {id} | Current recipient fingerprint and role pair, 42 MiB cap, seven days. Duplicate 409, check inbox |
| GET download, POST revoke | query id → bytes or {id} → {ok} | Recipient reads, either party revokes. Recheck expiry and revocation on repeat |

Operations after overview share its space prefix. Persistent identity, membership, title and audit metadata have no automatic disposal in v1. Define deployment retention before onboarding. Expired files are pruned with deletion retries. Guest bearer links cannot establish subject identity. No v1 transfer confers approval.

### Planned v2 operations

Prefix each path with /api/v2/spaces/{space}/projects/{project}/. Authenticate issuer and subject, then recheck tenant, membership, project, purpose, part and active recipient grant on every request including retries. Require exact fields. POSTs add operationId and expectedRevision (zero at creation). Atomically compare parent and commit resource, event and deduplication record. Scope the operation ID to actor, space, project and operation. Identical bytes replay the original result for seven days subject to current access. Changed bytes or parent return 409 with currentRevision. After seven days read state before a new operation. Never replay expired secrets or duplicate signatures, charges or notifications. GETs are repeatable without side effects.

| Operation | Request → response fields | Additional authorization and retention |
|---|---|---|
| POST challenges | purpose,role,part,publicKey,payout,network → id,nonce,subject,expires | Self, testnet only, five minutes, consume once and purge nonce |
| POST bindings | challengeId,subjectProof,keyProof,payoutProof → id,revision,status | Challenged principal, independent issuer approval required. Discard raw proofs after validation |
| POST policies | epoch,firstLedger,lastLedger,bindingIds,validatorDigest,deploymentDigest → id,revision,issuer,issuedAt,signature | Approved authority only, retain immutable signed history |
| POST revocations | bindingId,effectiveAt,reasonCode → id,revision,snapshotDigest | Independent authority, append-only, retain effective history |
| GET policies/{id} | revision → policy,validators,issuer,epoch,issuedAt,expires,revocations,signature | Authorized reviewer or participant, retain dated evidence for license lifetime |
| POST invitations | recipientId,role,part,purpose,expires,replaces → id,revision,mailStatus | Producer for assigned participants, admin for team. At most 24 h. Cancel predecessor atomically |
| POST invitations/{id}/decision | action,token → status,revision | Recipient accepts or declines once, issuer cancels without token. Purge token on use or expiry |
| POST objects | operation and revision headers, digest,recipientId,kind and ciphertext → id,digest,expires | Role-permitted sender, 42 MiB max. Remove orphan uploads within 24 h |
| POST revisions | parentId,objectId,digest,recipientIds → id,revision | Producer or authorized editor. Retain encrypted chain until project deletion |
| GET revisions/{id} | empty → id,parentId,revision,digest,objectId | Assigned readers only, immutable until deletion |
| POST rounds | kind,part,briefDigest,sourceDigest,termsDigest,orderDigest,objectId,expires → id,revision,status | Producer, expire at signed deadline. Revisions invalidate prior approvals |
| POST rounds/{id}/responses | part,objectId,digest → id,revision,status | Assigned musician. Store as pending until local signature verification. Preserve evidence with license |
| GET inbox | after,limit → items[{id,kind,revision,objectId,expires,status}],next | Recipient, remove expired entries. Deduplicate mail by event and recipient until expiry |
| POST settlements | network,checkout,payer,orderDigest,txHash,journalObjectId → id,revision,status | Payer or authorized producer, one record per order. Retain with license. Reconcile by hash before retry |
| GET settlements/{id} | empty → status,txHash,proofDigest | Participants. Only independent v1 replay establishes verified settlement |
| POST deliveries | recipientId,editionDigest,allowedObjectIds,expires → id,revision,status | Producer or authorized editor after local permission checks. Seven days maximum |
| GET objects/{id} | grantId → ciphertext | Named recipient, current revision and explicit artifact permission. No access after expiry or revocation |
| POST deliveries/{id}/revoke | empty → revision,status | Issuer or admin. Deny immediately and queue object deletion |
| POST deliveries/{id}/feedback | objectId,editionDigest → id,revision,status | Active recipient only. Preserve with project until deletion |

Delete expired or unreferenced ciphertext within 24 h with retries and bucket lifecycle backstop. Purge backup copies within 30 days. Keep only opaque actor, object, time and outcome for 30 days of access audit. Retain signed evidence separately through the license interval. A downloaded copy cannot be recalled.

Return JSON {error,code} for v2 failures, v1 uses {error} for API failures. Use 400 invalid_input, 401 sign_in, 403 denied, 409 conflict, 410 expired, 413 too_large, 429 rate_limited and 503 unavailable. Do not expose resource existence outside scope. Only retry transient failures with the same operation ID and bounded backoff. A missing or incompatible capability response disables collaboration.

## Compatibility checks

- Checkout v1 still signs exact ordered bytes and three distinct slots. A round, login or operation ID cannot replace quote or final consent.
- Receipts v1 keeps the public collector independent, with hash registration, private recovery and full transaction-set verification. Workspace status cannot authorize resubmission.
- Media v1 retains PCM, RIFF/STPF, arrangement and backup bytes. Ciphertext digests only check transport. Apply source restrictions before encryption.
- Review v1 receives unchanged brief, policy and validators after independent authentication. Preserve all six checks and Pass, Fail and Unknown. API errors cannot promote a finding.
