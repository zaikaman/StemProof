# Historical non-ZK counteroffers on Stellar Testnet

For current settlement, encrypted negotiations and proof generation see [Phase 8.1](zk-confidential.md).

On December 26, 2026 one operator used two project-controlled Testnet wallets, a disposable PostgreSQL workspace and Chromium. The producer requested 6 XLM for Golden Chords. The musician selected **Encrypted ERC-7984**, checked the transfer opening, backed up the view key and signed a 7 XLM counteroffer. The buyer checked the same files, signed once and downloaded the certified receipt after the archive checkpoint.

| Evidence | Testnet ledger | Files under `fixtures/confidential/` |
| --- | ---: | --- |
| [Studio checkout](https://stellar.expert/explorer/testnet/tx/4dc76a0646b98dedcbdcca04497344fae88092ebc5ea397bf409d6ed5c26eeb8) | 6455773 | `studio.conf` and `studio.spview` |
| [Independent adapter checkout](https://stellar.expert/explorer/testnet/tx/593cd58e8d594fcbab56e860f4b85e6f169d02d804b552483afbe6ec2510d10b) | 6455570 | `checkout.conf` and `rehearsal.spview` |

Both receipts are historical. The deliberately published openings reveal these two demonstration amounts to everyone. They grant no wallet authority. Do not publish real openings. The ledger retains public addresses, timestamps, network fees, recording digests and links between calls. The separate 100 XLM funding deposit was public.

## Inspect the ledger

- Checkout `CDHSPVVIR7EYWPT6NKXBWH4KQZ5WQDBWHDRLFH5QQK3NU4YQJDQIYUWO`, optimized WASM SHA-256 `f18c6cf78fb758645b79c981b3bb0c7d4ac54da1d6ad0bfc879ed832d51f348f`.
- OpenZeppelin confidential token `CBJUML7N62TDXWTBHQUWJFJD7MT25FECYLNXVSB733K7XLRERBNSSTTM`.
- Verifier `CCQFVDZPJAQKBIMA26GXRA225L64IA7T6HUQE2DJ2OGMKNOA3TMMBR35` and auditor registry `CBNXX3LLZH3GTCEFSMDRQUOBHCUML432CPCHWXUYKS544IIV33ULXDWB`.

The RPC returned SUCCESS for both transactions. The Studio transaction hash is `4dc76a0646b98dedcbdcca04497344fae88092ebc5ea397bf409d6ed5c26eeb8`. Inspect its two contract events. The token's `transfer` topics identify buyer and musician. Its payload contains only `b_tilde`, `b_tilde_aud_s`, `r_e_point`, `r_tilde_aud_r`, `r_tilde_aud_s`, `sigma`, `v_tilde`, `v_tilde_aud_r` and `v_tilde_aud_s`. The checkout's `settled_v4` contains order ID, asset, digest, mux ID list and mode 1. Neither event includes a plaintext payout. Both public price fields are zero placeholders. The signed order binds the exact TransferData hash and a salted terms digest. The contract reserves the order and invokes the token atomically. A rejected transfer rolls back the reservation.

## Replay without a network

After `pnpm build`, open `dist/verifier.html` and expand **Check a confidential payment**. Select `studio.conf`, download the redacted PDF, then attach or drop each key. The following PowerShell checks exercise the same cases on Windows.

```powershell
$receipt = 'fixtures/confidential/studio.conf'
./dist/stemproof.exe verify-confidential $receipt --policy fixtures/confidential/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/studio.spview --policy fixtures/confidential/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-confidential $receipt --view-key fixtures/confidential/rehearsal.spview --policy fixtures/confidential/policy.json --validators fixtures/trust/validators.toml
```

| Input | Verdict and reason | CLI exit | Visible payout |
| --- | --- | ---: | --- |
| Receipt only | Unknown / VIEW_KEY_MISSING | 2 | Redacted |
| Matching opening | Pass / CONFIDENTIAL_MATCH | 0 | 7.0000000 XLM |
| Other order's key or altered commitment | Fail / CONFIDENTIAL_MISMATCH | 1 | Redacted |

The packaged SDK exports `verifyConfidential(receiptBytes, optionalKeyBytes, { policy, validators })`. The amount is a decimal string in stroops on pass and null otherwise. The second checkout reconciles to 23741235 stroops. The Rust verifier authenticates the Externalize certificate against the pinned Testnet validators, transaction inclusion, invocation and authorization tree, both emitted events, return digest, grant signature and validity window. It checks the scoped opening against the Grumpkin transfer commitment. It relies on Testnet consensus and the deployed token verifier for proof execution.

- Run `pnpm exec playwright test confidential-erc7984.spec.ts --workers=1` after the build. CI signs a fresh counteroffer with isolated wallets, reaches the payment confirmation and replays the already-spent proof's certified settlement offline. Only the live rehearsal above submitted that payment.
- The browser review covered 320, 390, 768 and 1440 px, both themes, the backup requirement, export, clipboard clearing, file replacement, drop, PDF text and redaction. Dashboard delivery used the original buyer and payee wallets. A wrong passphrase failed, the right one downloaded the exact opening and **Hide amount** restored redaction.
- `pnpm test` runs contract validation, rollback, receipt tampering, scoped nonce checks, native CLI exit codes, WASM parity and Chromium. `pnpm build` also exercises the installed SDK package. The receipt proves one Testnet payment. Check WAV integrity, campaign scope and license rights separately.

## Prepare a new transfer

Follow the [Phase 8.1 rehearsal](zk-confidential.md). The current prover and Studio target a separate ZK deployment. These two older receipts remain available for offline comparison.

## Trust and scope

The optional Testnet deployment supports one negotiated recording per atomic transfer. Plaintext multi-recording checkout remains separate. Confidential payments stay outside public dashboard totals and CSVs. In this older rehearsal the negotiation service could read the quoted price. The token's registered auditors have their own protocol access. The application’s per-order opening is distinct from a token auditor's long-term secret.

The `CONF` v1 table has a 20-byte header with magic, version and three big-endian u32 lengths. Header, public order and transfer share a 2 MiB ceiling. The separate certificate follows under the normal proof budget. `SPV1` contains the 32-byte transfer hash, u64 amount and 32-byte opening scalar. The authenticated delivery service stores a 120-byte AES-GCM envelope with a fresh 16-byte salt, 12-byte IV and 16-byte tag. PBKDF2-SHA256 uses 600000 iterations. The epoch, order and recipient are authenticated data. A buyer signature covers the recipient, ciphertext and receipt. Signed retrieval attempts are audited. Migration 009 follows the existing 006–008 migrations.

The [OpenZeppelin Stellar release](https://github.com/OpenZeppelin/stellar-contracts/releases/tag/v0.8.0) supplied the original transfer circuit and contracts. The historical ABI and bytecode were compiled from [the transfer circuit](https://github.com/OpenZeppelin/stellar-contracts/tree/v0.8.0/packages/confidential/circuits/transfer) with Noir 1.0.0-beta.11. The original prover used bb.js 0.87.0. See [the included MIT license](../../scripts/confidential/LICENSE-OpenZeppelin) and [upstream privacy limitations](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting). This version uses non-ZK UltraHonk. The absence of plaintext event amounts does not establish full witness privacy. The StemProof adapter has no independent audit. Keep this rehearsal on Testnet.
