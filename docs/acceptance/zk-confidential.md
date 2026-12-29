# Confidential transfer verification

The [two PLONK examples](zk-compliance.md) pair the private-terms proof with a certified encrypted transfer. The token proof and the terms proof serve different purposes. Check the [current deployment](../release/deployments.md) and the proof system listed by the independent policy before trusting either. The earlier non-ZK ERC-7984 pilot format (`CONF` v1 / `SPV1`) is documented in [erc7984-confidential.md](erc7984-confidential.md).

## Review a scoped opening

Use the sealed and opened transfer examples from the [SDK](../../sdk/README.md) as isolated token regression tests. A missing opening must leave the amount unknown. A mismatched opening must fail. Never distribute a wallet secret or a general auditor credential to review one payment.

## What remains visible

- Both wallets, timing, fees, recording and order linkage remain public. Deposits reveal their amounts. Token auditors have protocol access. A scoped opening reveals one payment to anyone holding it.
- Offers and replies use wallet-authenticated P-256 device keys and AES-256-GCM. Authenticated data binds the deployment, parties, keys and request context. Replies also bind the original ciphertext, request ID and signed digest. The service sees routing metadata, hashed campaign and recipient tags, status, expiry, mode, ciphertext lengths and timing. Repeated tags are linkable.
- Apply migrations 009 and 010. Older plaintext rows remain stored and are excluded from encrypted inboxes. Other workspace features and public settlement have their own disclosure rules. Encrypting a negotiation does not hide a later public payment.
- The private device key stays non-extractable in browser storage. A replacement receives future requests. Clearing storage can lose access to prior messages. There is no key recovery or forward secrecy. The browser, running Studio code and signing device must be trusted.
