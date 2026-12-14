# Certified settlement · 2026-12-15 +07:00

T047–055, main 5498061 plus working changes, Windows x64 MSI MS-7D90. The local result is positive. T056 was completed in the subsequent laptop run below.

Ran scripts/fixtures/collect.ps1 with -Order a and b and the respective transaction hash from [the capture log](hour-24.md). Pinned exnode requested operation zero with --txset. Archive backoff retried evidence lookup for B until checkpoint 6249599 published. The raw bundles and SHA-256 sidecars are under fixtures/receipts/a and b.

| Order | Certified ledger | Close (+07:00) | Saved (+07:00) | Bytes |
|---|---:|---|---|---:|
| A | 6249523 | 01:01:08 | 01:02:50 | 181795 |
| B | 6249541 | 01:02:38 | 01:07:42 | 134719 |

The separate [testnet policy](../../fixtures/trust/policy.json) covers ledgers 6249449 through 6250949 only. See [checkpoint and roster provenance](../../fixtures/trust/profiles.md). Independently authenticate the policy and validator hashes. The contract ID and code were checked at enrollment. The certificate authenticates the invocation under the chosen network and validator set. It cannot prove the present code or the legal identities of controlled roles.

~~~powershell
cargo build --locked --offline -p stemproof-cli
cargo test --locked --offline -p stemproof-verification --test settlement --test events
$trustArgs = @('--policy','fixtures/trust/policy.json','--validators','fixtures/trust/validators.toml')
./target/debug/stemproof.exe proof fixtures/receipts/a/order.json --proof fixtures/receipts/a/proof.json @trustArgs
./target/debug/stemproof.exe proof fixtures/receipts/b/order.json --proof fixtures/receipts/b/proof.json @trustArgs
~~~

Both native audits returned the expected ledger, transaction and three 20,000,000 stroop credits in order. Unmodified transaction sets, source authorization including all transfer children, order commitments, change-sensitive signatures, exact typed return and event lists matched. The fixture test initially failed while archive files were absent. Both directions of substitution then returned WRONG_ORDER. Duplicate claims, altered event order or return XDR, incorrect emitter, type, amount, destination, network, epoch, policy hash and authorization shape were rejected. Missing N transactions returned PROOF_INCOMPLETE. Out-of-interval policy returned NO_COVERAGE. No false passes observed. See [the portable rehearsal](hour-48.md) for the remaining review.

## T056 · Second computer

The [ASUS laptop run](../acceptance/us1.md#returned-laptop-results--2026-12-15-bangkok-time) on 2026-12-15 +07:00 matched the two archived proofs above (181,795 and 134,719 bytes). Both orders passed with three payments. Both crossed receipts returned WRONG_ORDER, the altered event returned INVALID_PROOF and the other network returned NETWORK_MISMATCH. No false pass. The operator confirmed disconnection throughout. The log's adapter availability flag was true at both endpoints.
