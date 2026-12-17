# Data handling

| Fields | Location and readers |
|---|---|
| Network, contract, asset, payer, order ID, slots, musician public keys, source hashes, salted terms commitments, payees, prices, deadlines, consent signatures, fee, ledger, transaction and events | Public chain and archives. Known recordings can be recognized by reuse of their hash. |
| Profile and hash, state, attempts, capture XDR, timing, proof and errors | Collector SQLite and operator backups. Anyone knowing the hash can request public evidence. The edge can observe IP and origin. |
| Draft title, IDs, participant labels, recordings, quote files, agreements, salts, permissions, dates, editor, arrangement, offers and approvals | Local studio browser profile and explicit private exchanges. Send only the necessary request, recording, terms or response to each collaborator. |
| Signed envelope, sequence, bounds, attempts, fee, metadata, terms and signed order | Local journal and private recovery exports. An unexpired envelope is sensitive. Keep encrypted backups separate from the browser. |
| Wallet authorization and key material | The wallet signs approvals and payments. Private transfer unlock signatures and derived secrets stay in the browser. Treat these signatures as secrets. The service stores the encrypted OpenPGP private key, public key, wallet address, salt and transfer ID. Stop sync after use. |
| Master, source PCM, original agreements, editor signature, recipe and proof | Plaintext private WAV and matching backup. Only the authorized recipient receives these. The listening WAV contains only stereo PCM and format. |
| Brief, policy and validators | Reviewer files and in-memory session. Public keys and labels can identify participants. Share separately with intended reviewers. |
| Verdicts, transaction and fingerprints, agreements | JSON report omits agreement prose. PDF and original text exports include private terms. Anyone with the files can read them. |

Use access-controlled storage. No telemetry is required. Preserve the journal, all matching sources, verified proofs, authorized editions and independently supplied trust files before clearing site data. Save keys separately and check that each owner can reopen them. Resolve pending payments first. Close other tabs, clear the studio origin's IndexedDB and site data in browser settings to delete all local drafts together. Delete downloads and backup copies separately according to retention agreements. Reset the verifier or close it after use. Deletion cannot retract distributed plaintext files, revoke signatures or erase chain history.
