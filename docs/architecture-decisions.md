# From a license to an offline decision

```mermaid
flowchart TD
  M[Musicians sign recording grants] --> W[Buyer wallet authorizes ordered checkout]
  W --> C[Soroban checks grants and settlement marker]
  C --> P[Native transfers to external payees]
  P --> R[Collector records Testnet transaction and ledger evidence]
  R --> D[Producer delivers WAV and optional private backup]
  D --> V[Offline Rust verifier via CLI or WASM]
  B[Client supplies independent brief] --> V
  T[Reviewer chooses trusted deployment and validators] --> V
  V --> O[Pass, fail or unknown]
```

| Decision | Tradeoff and trust boundary | Regression check |
| --- | --- | --- |
| [Shared Rust engine](../crates/verification/src/review.rs) | CLI, WASM and SDK share verdicts and can share a bug. Independent historical inputs and tampering tests check the expected reason as well as parity. | [Tampered cases](../tests/parity/tampered.test.ts) |
| [Atomic settlement](../contracts/checkout/src/settle.rs) | A failed transfer rolls back every payment. A retry needs the original order ID. Identical replay and changed terms are rejected separately. Self-owned slots pay nothing. | [Generated payout traces](../contracts/checkout/src/test_generated.rs) |
| [Client-supplied brief](../crates/verification/src/scope.rs) | Identical PCM can have two valid purchases. The editor must get the intended campaign independently. A brief supplied only by the seller cannot establish client intent. | [Crossed and matching purchases](../scripts/check-sdk.mjs) |
| [Portable evidence](../crates/verification/src/backup.rs) | Offline verification depends on the reviewer's trusted policy, validator set and covered ledger range. Evidence may contain recoverable recordings. The service can omit files or change a link, preview or description. It cannot make altered signed inputs pass with the same trusted keys. Revocation stops future access through the link and cannot recall copies. | [Review download and revocation](../apps/workspace-service/test/reviewRoundTrip.mjs) |
| [Three outcomes](../sdk/intake.mjs) | Pass supports the supplied use under the selected policy. Fail identifies a contradiction. Unknown means evidence is insufficient. Both fail and unknown hold delivery. Verification does not establish legal ownership. | [Offline browser rehearsal](../tests/e2e/full-orbit-offline.spec.ts) |

## Byte limits

[Rust budgets](../crates/package/src/limits.rs) limit WAV files to 96 MiB, embedded or v1 evidence to 60 MiB, settlement proofs to 20 MiB and individual brief, policy and validator records to 128 KiB each. UTF-8 bytes count. [Arrangement backups](../crates/package/src/multitrack.rs) include the packed source envelope and have a separate exact maximum. Read the [generated values](../packages/protocolLimits.ts) before allocating. Passing a size check says nothing about file validity. The service's 24 MiB catalog request and 240 MiB review request caps include multipart overhead. Preview storage has a separate 24 MiB limit.

Run `node scripts/checkout-costs.mjs` for checkout-only host estimates in dist/quality/checkout-costs.json. Payee numbers identify repeated destinations within each case. The native test host uses simulated authorization and a test asset. CPU, memory and ledger I/O are neither network fee quotes nor the audio timings from `pnpm bench`.
