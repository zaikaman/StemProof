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

Existing /api/v1 stays available as documented below. The implemented v2 trust and private revision operations are described below. Remaining v2 routes are design commitments. Use same-origin HTTPS, verified HttpOnly sessions, no-store and JSON except for encrypted bytes. Reject wrong Origin on writes. GETs are read-only except the one-use OIDC flow. Use UUIDs for resource IDs, lowercase SHA-256 for digests and UTC times. Never include bearer secrets in logged paths.

### Current v1 compatibility

| Method and suffix | Input → successful response | Scope, retry and lifetime |
|---|---|---|
| GET capabilities | empty → {network,profile,checkout,collaboration} | Public, repeatable database readiness check, uncached |
| GET login, callback | optional resume=join then code,state and flow cookie → redirects | PKCE, nonce and verified email, ten-minute single-use flow. Only the fixed Team return is allowed. Keep the invitation fragment in the originating tab for up to ten minutes and reopen it manually on failure. |
| POST renew | {} → {ok} | Verified members rotate the current cookie for 12 hours. Restart pending challenges. Expired sessions must sign in again. |
| POST profile | {displayName,setup} → {ok} | Verified member only. Own professional name and next step (start, backup, wallet or review). Editable hints confer no authority. |
| POST logout | empty → {ok} | Delete caller session, repeat safe |
| GET me | empty → {id,email,guest,notifications,spaces[],profile} | Current member 12 h or guest 7 d, repeat safe. Multiple project grants in one space require the scope query parameter with the project UUID on space operations. |
| POST preferences, key | {notifications} or {key} → {ok} | Own identity, replace until changed, retry identical value |
| POST spaces | {id,name} → {id} | Member only, UUID deduplication. Confirm ownership via me |
| GET invitations | empty → {invitations} | Verified account only. Eligible invitations across all spaces, sorted by expiry, independent of membership in other spaces. Each row contains id (UUID), workspace (name), project (title or null), role, part, inviter (display name or role), expires (UTC). |
| POST invitations/{id}/respond | {decision} → {space,project,role} or {declined:true} | Accept only `accept` or `decline`. The resulting space and optional project are UUIDs. The account must match the verified recipient. An inaccessible or stale ID returns 410. Refresh the list after an uncertain response. |
| POST accept | {token} → {guest} | Once within 24 h. Require invited email for verified accounts. Only project invitations permit legacy bearer guests. Conflicting membership returns 409. Never retry blindly. |
| GET spaces/{space}/overview | empty → {members,projects,activity,parcels,invitations} | Current membership, project and role filtered, repeat safe |
| POST project | {id,name,version} → {id} | Producer or admin, zero creates, conflict 409 requires reread |
| POST invite, cancel | {email,access,project} or {email} → {ok} | Admin, owner for admin grants. Replacement invalidates prior token. Check overview before retry |
| POST role, remove | {id,access} or {id} → {ok} | Owner assigns roles, admins remove lower roles. Refresh before retry |
| POST share | query id,project,recipient,key,kind plus ciphertext → {id} | Current recipient fingerprint and role pair, 42 MiB cap, seven days. Duplicate 409, check inbox |
| GET download, POST revoke | query id → bytes or {id} → {ok} | Recipient reads, either party revokes. Recheck expiry and revocation on repeat |

Operations after overview share its space prefix. Studio sends X-StemProof-Account with the current identity UUID or anonymous on Team calls. A mismatch returns 412 on authenticated operations and invitation acceptance. The cookie establishes identity. A project-specific removal takes the project UUID alongside the member ID. Omitting project removes workspace access across all projects. Persistent identity, membership, title and audit metadata have no automatic disposal in v1. Define deployment retention before onboarding. Expired files are pruned with deletion retries. Guest bearer links cannot establish subject identity. No v1 transfer confers approval.

### Planned v2 operations

Prefix each path with /api/v2/spaces/{space}/projects/{project}/. Authenticate issuer and subject, then recheck tenant, membership, project, purpose, part and active recipient grant on every request including retries. Require exact fields. POSTs add operationId and expectedRevision (zero at creation). Atomically compare parent and commit resource, event and deduplication record. Scope the operation ID to actor, space, project and operation. Identical bytes replay the original result for seven days subject to current access. Changed bytes or parent return 409 with currentRevision. After seven days read state before a new operation. Never replay expired secrets or duplicate signatures, charges or notifications. GETs are repeatable without side effects.

| Operation | Request → response fields | Additional authorization and retention |
|---|---|---|
| POST challenges | purpose,role,part,publicKey,payout,network → id,nonce,subject,expires | Self, testnet only, five minutes, consume once and purge nonce |
| POST bindings | challengeId,subjectProof,keyProof,payoutProof,optional payoutFormat → id,revision,status | Challenged principal, independent issuer approval required. Discard raw proofs after validation. Set payoutFormat to sep53 only for a Stellar wallet message signature over the same payout text. Omit it for raw Ed25519. Never retry under a different format. |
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

## Phase 4 enrollment wire details

The v2 trust operations are implemented. See Phase 6 for the separate private revision chain. All paths below use the project prefix above. See [operator setup](../../../docs/operations/full-orbit-trust.md#phase-4-operator-setup).

- GET trust returns revision, history ordered newest first, bindings visible to the subject or designated reviewer, reviewer, available and pending. History entries contain id, revision, issuer, first_ledger and last_ledger. Read the trust revision before each mutation. Challenges do not advance it. Other successful writes increment it independently of the project title.
- POST challenges accepts purpose enroll, renew or replace. Role is musician or editor. Part is the public roster label. Use a lowercase hexadecimal Ed25519 key and a separate Stellar G address. Editors send null payout and null payoutProof. The response also contains statement and subjectProof. Check every statement field against the intended enrollment, including subject UUID, scope, role, part, purpose, keys, network, epoch, issuer, expiry and revision. The OIDC session binds subjectProof via HMAC-SHA256 over the subject domain. Return it unchanged from that session. Never log the challenge or proofs.
- POST bindings takes lowercase hex signatures. Use raw Ed25519 for the signing key. For the payout, use raw Ed25519 or explicitly select sep53 for the wallet message. Construct the UTF-8 bytes of stemproof/enrollment/1/ followed by key or payout, one LF and canonical JSON of statement. Use [proofBytes](../../../packages/ui/src/managedTrust.ts). The server consumes the challenge on successful commit. A pending binding cannot authorize a purchase. Revoke before changing or renewing. Only an independently configured reviewer may approve. Escalate conflicting claims to that reviewer.
- POST policies accepts a nonempty set of proven binding IDs. The ledger interval must follow all earlier versions. The issuer signs the [canonical payload](../../../packages/ui/src/managedTrust.ts) with Ed25519. Sort object keys in UTF-16 order recursively, preserve array order, use JSON string escaping and safe integers, omit whitespace and encode as UTF-8. The policy and validators are exact UTF-8 strings. Envelope timestamps are UTC Unix milliseconds. The embedded v1 policy still uses decimal seconds.
- GET policies/{id}?revision={policyRevision} returns payload and signature for the newest snapshot of that immutable policy. Check scope, ID and policy revision against the requested version. The ledger interval and epoch are inside the signed policy. POST snapshots with policyId, operationId and expectedRevision advances asOf without changing the policy. Refresh through the independent reviewer after settlement. POST revocations accepts UTC effectiveAt no later than now and reasonCode withdrawn, compromised or replaced. It appends a signed snapshot to every affected version atomically. Both writes return id, revision and snapshotDigest, the digest of the canonical list of affected packet digests.
- Expired challenges are pruned every minute. Operation events retain opaque IDs, request digests and public results for 30 days. The retry window is seven days. Never retry a consumed or expired challenge. Signed history, binding references and revocations are retained for the license lifetime.

## Phase 6 implementation

Studio uses the existing verified session and the following narrower wire format for US4. These operations take precedence over the planned v2 rows above. The service cannot read or validate an encrypted order. It holds transfers and private snapshots. Only the client can advance an approval round.

- Under the v2 project prefix, GET revisions returns the signed-in producer's current revision and ciphertext digest, initially zero and null. GET revisions/{positive integer} returns that immutable ciphertext. POST revisions takes application/octet-stream and query fields operationId, expectedRevision and digest. It returns revision and digest. Reuse identical ciphertext for a retry. An old parent or changed operation returns 409. Retries expire after seven days. These calls require a matching X-StemProof-Account and an active verified producer, admin or owner. Each actor has a separate chain. The producer's signed OpenPGP plaintext is a four-byte big-endian JSON length, UTF-8 metadata and three consecutive PCM buffers. Metadata binds account, route, policy, version, draft, ordered digests and sizes. Local conflict backups use version zero. Signatures here authenticate the transfer key only.
- Under the v1 space prefix, POST invite adds verified=true and optional part. A project musician requires drums, bass or keys. A producer can issue or cancel their own scoped musician or client invitations. For verified project invitations, link=true returns a private fragment and skips SMTP. Both delivery options appear in the recipient’s Inbox. Legacy project guest links are excluded. The invitation UUID stays stable through mail retries and changes on replacement. Link and Inbox responses lock and consume the same row. The authenticated account, issuer privileges, project and conflicting memberships are checked before redemption. Admin and owner grants retain the existing restrictions. Replacement invalidates the old link for that address in the space. POST /api/v1/accept takes token and optional decline=true. Recheck the invited verified address, the issuer's authority and one-time status. Overview includes pending delivery status. Old v1 bearer guests cannot join the verified snapshot or digest transfer flow.
- POST share adds ciphertext digest and optional part to the v1 query. Use a fresh UUID per transfer and repeat the exact encrypted bytes for retry. A current recipient grant and matching public key are required. Project musicians can only exchange their assigned part. The additional kinds preview and payment carry a short mono WAV and a testnet transaction hash respectively. Neither supplies approval or settlement evidence. GET overview returns active sent and received parcels and invitation declines. POST opened takes id and marks a recipient item read. An opened item may still fail local validation. Review and revoke use the existing download and revoke operations.
- SMTP jobs are keyed by event, claimed with row locks and retried with backoff until expiry. A new attempt rotates an invitation secret. A crash after SMTP acceptance but before database commit may produce another message. Only the current invitation works. The worker does not log recipients, links or provider errors. Incomplete uploads have a separate reservation. Publication removes it transactionally. Cleanup retries abandoned objects after one hour. Retain snapshots separately from expiring transfers.

Run the [Phase 6 checks](../../../docs/acceptance/full-orbit-connected.md) before enabling collaboration.

## Phase 7 payment updates

The scoped v1 payment parcel remains encrypted to a selected musician. Studio reads legacy lowercase transaction hashes as references only. New plaintext uses UTF-8 JSON capped at 2 KiB with schema stemproof/payment/1, profile, part, orderId, txHash, price, payee, state and ledger. Price is an unsigned decimal stroop string. The profile resolves to the pinned testnet deployment. The part must match the parcel. No other part, agreement, wallet secret or signed envelope is included.

The producer explicitly shares a submitted, unresolved, failed, confirmed or verified snapshot. Failed includes conclusively expired attempts. Confirmed requires matching settlement or saved evidence. Only a successful local replay against the current trust files enables a verified update with a positive ledger number. Other states use null for ledger. A recipient sees a producer statement and must independently check the delivered WAV, transaction and payout. No parcel mutates the order journal or authorizes a send. Workspace settlement endpoints remain proposals.

## Phase 8 protected deliveries

Use the existing verified v1 space routes below for US6. They replace the proposed v2 delivery rows for this increment. One encrypted parcel is one grant. Granting or revoking a backup and a listening file requires separate actions. The server sees identifiers and sizes. It cannot inspect ciphertext for recordings or authenticate a license.

- POST share adds edition (64 lowercase hex), optional parent (a distinct original edition digest) and hours (integer 1–168) for private, backup and listening. Require a matching account header, verified identities, current recipient transfer key and ciphertext digest. The grant includes the existing project, sender, recipient, parcel UUID and storage reference. Retry only identical bytes and metadata. Older unscoped deliveries require reissue. The Studio writer checks signed inputs and permissions before encryption. Confirm the client ID and transfer fingerprint separately. Workspace membership alone cannot bind a person to a license.
- GET download requires id and edition. Both before and after object retrieval check the session, recipient, roles, project, expiry and revocation. The final locked check authorizes the response. Check the ciphertext digest before release. The client verifies any private edition independently against its brief and trust inputs. A clean WAV has no embedded proof of purchase. A backup may identify a different valid purchase for identical audio.
- POST feedback takes id, edition and request. Allowed requests are shorter, evidence, campaign and mix. Repeating a category for the same parcel is idempotent. Only an active recipient can submit. No free text, agreement, authentication secret or signing material is recorded. A request does not expand the license.
- GET overview includes up to 100 recent deliveries for the issuer or workspace administrator, with access totals, last retrieval and requests. The separate access log retains parcel, actor, time and outcome for 30 days. POST revoke takes id and stops subsequent retrievals. The existing parcel cleanup removes ciphertext. Files already transferred remain with the recipient. Revoke each outstanding grant when replacing an edition.
- Brief approval stays in the current review and clears on input changes. A recut retains original terms and payment evidence. The parent reference in Team is sender-supplied. Compare the two verified editions and their order and settlement separately.
