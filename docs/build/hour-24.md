# Checkout evidence · 2026-12-15 +07:00

Windows x64, Phase 2 working tree on `main`. No mainnet action.

## Local evidence

- T023–024 node scripts/fixtures/vectors.mjs generated the public known answers once with disposable Ed25519 keys. Keep these fixed for replay. Regeneration changes the corpus. Rust cases in canonical.rs reject ambiguous scalar and field encodings and compare both nullable and fixed recipe commitments with Node. The edition and PCM suites use the same file.
- T026–031 cargo test --locked --offline -p stemproof-package -p stemproof-audio. Initially failed with missing modules. After implementation passed the PCM boundaries, unmodified WAV import and truncated WAV rejection, both signature domains, changed order and fixed arrangement controls. Source hashes include frames and PCM only.
- T025 and T032–038 cargo test --locked --offline -p stemproof-checkout. Both vector orders returned the Node digest. The controlled token records the payer balance on each executed transfer outside the rolled-back ledger. A 50,000,000 stroop opening balance reached callbacks with 50,000,000, 30,000,000 and 10,000,000. Final payer balance 50,000,000, all recipients zero, no marker, no surviving events. The authorized 60,000,000 setup paid 20,000,000 each, returned the digest, stored ledger 101 and emitted the three transfer events followed by settled. Missing authorization, an altered consent and reuse failed without surviving changes. This is a host test.
- T039 ./scripts/build-contract.ps1 with Stellar 30.0.1 and locked Rust dependencies produced 6,938 optimized bytes. SHA-256 e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1. Reviewed contracts/checkout/abi.json against v1. Public functions __constructor, checkout and settled only. Checked the compiled export list separately. CLI TS generation is deprecated in this version. The script normalizes type imports for verbatimModuleSyntax. Added the existing locked buffer 6.0.3 as a direct binding dependency. pnpm --filter @stemproof/stellar typecheck passed.

## Live preflight

The operator approved testnet deployment at most 5 test XLM and two controlled purchases totaling 12 test XLM plus at most 2 test XLM in fees. Accounts and local demo signing keys remain outside the project. Use Windows secure storage for wallet keys and current-user DPAPI for separate raw Ed25519 signing keys. No claim of independent human identity or rights review.

The guard confirmed Protocol 30. Upload 913cee8f374afdd5bcd27d491d9dd2bf7fffdda42ce7a07d542f64093e5caee4 succeeded in ledger 6249445. Simulated fee 24,283 stroops, charged 18,617. Constructor simulation proposed 68,870 stroops, charged 56,187 in ledger 6249449 (`df0441fdb3d9a6f7abda09fb0da78acfd76959d7a48ad4b599ec409020c84dcd`). Total charged deployment cost 0.0074804 test XLM. T040–041 node scripts/fixtures/readback.mjs checked the source, salt, constructor, native SAC and SHA-256 obtained via stellar contract fetch. See [deployment](../../fixtures/trust/deployment.json).

T042–046 operator-approved local demo only. Compared each payout against separate CLI identity records and the four signing fingerprints against the separate public files. Reviewed the order drafts and confirmed campaign, flags 127, null initial arrangements and same recipient before approval. `node scripts/fixtures/sign-orders.ts` (since removed) `prepare NAME` then `sign NAME DIGEST` with NAME negative, a or b. Native order accepted all three preliminary and final signatures per order. The negative case using one stroop in slot 2 failed RPC simulation with HostError Error(Contract, #14). No payer signature, submission or fee. The host rollback evidence above is separate.

Ran `node scripts/fixtures/capture.ts` (since removed) `watch a` in an independent process, simulate NAME, stellar tx sign on the reviewed body and send NAME HASH with explicit hash approval. Order B was re-simulated after Order A advanced the payer sequence number. The watcher acknowledged durable registration and persisted both results after submission. `node scripts/fixtures/export-capture.mjs` (since removed) copied only public transaction fields. No secrets or signed attempt journals in fixtures.

| Order | Ledger | Proposed / charged stroops | Result |
|---|---:|---:|---|
| [A](../../fixtures/receipts/a/capture.json) | 6249523 | 115846 / 99076 | Three account creations with 20,000,000 each |
| [B](../../fixtures/receipts/b/capture.json) | 6249541 | 116133 / 99347 | Three updates from 20,000,000 to 40,000,000 each |

node scripts/fixtures/balances.mjs returned three absent accounts at ledger 6249437, then 2 test XLM each at 6249533 and 4 at 6249541. Decoded the actual TransactionMeta v4 operation changes and matched the three created G addresses and later updates against the separate roster. The payer debit was 60,000,000 in each operation. Fees totaled 198,423 stroops. Both purchases are distinct and use the same three sources. cargo test --locked --offline -p stemproof-verification --test events matched the captured envelopes, authorization trees, return values and events. Only certified archive replay can establish offline settlement.
