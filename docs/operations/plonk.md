# PLONK verification and key governance

The Testnet checkout uses snarkjs PLONK over BN254 with the public power-14 [Powers of Tau transcript](https://github.com/iden3/snarkjs#7-prepare-phase-2). [PLONK setup](https://github.com/iden3/snarkjs#15-setup) derives the circuit key from the universal transcript. No new circuit-specific ceremony or independent phase-two participants are required. Security still relies on correct setup, at least one honest contribution with discarded randomness, the circuit and the verifier. Verifying a transcript cannot establish erasure.

## Rebuild before release

Install the [pinned tools](../build/toolchain.md), including Stellar CLI 30.0.1 and wasm-bindgen 0.2.130. From the repository root in PowerShell, run the following with network access for the first run.

```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm plonk:ci
```

The check builds the browser verifier bindings and both checkout variants needed by the compiled settlement tests before running those tests. A prior `pnpm build` is unnecessary.

1. Review the [circuit pins](../../circuits/private-terms/plonk/manifest.json) and compare the BLAKE2b-512 digest to the published power-14 transcript. The check verifies the transcript and compiles the circuit.
2. Reproduce the proving parameters and verification key. CI compares bytes and hashes, generates a fresh proof and checks a changed public signal. Proof randomness makes proof bytes different across runs.
3. Build the optimized contract with `--features plonk`. The CI step compares the WASM and verification key to the [deployment record](../../fixtures/trust/v4-deployment.json). Contract and Rust tests exercise the pinned verifier. Run [browser verification](../release/testing.md) separately.
4. Check the [registration transaction](../release/transactions.md) and run `pnpm verify:testnet --hosted`. Stop on any unexplained difference.

## Verification boundary

Mode 2 accepts a 1,220-byte `ZKPL` envelope. It contains the magic, 32-byte key hash, 128-byte network/checkout/order/grant binding, nine 32-byte public signals, nine G1 commitments and six scalar evaluations. Signal order is fixed by the manifest. The 1,088-byte verification key encodes eight G1 points, two G2 points and ten scalar values. The browser fetches the proving parameters only when needed and checks the SHA-256 pin. The offline verifier needs no proving key.

The diagnostic `verify_plonk` only verifies a proof in context. Payment requires `checkout_v4`, signed grant checks, the confidential token transfer and certified ledger evidence. The token has its own separate verification logic. Wallets, timing and public flags remain visible. The public Winter witness in [test-input.json](../../circuits/private-terms/plonk/test-input.json) exists to reproduce a disposable Testnet example. Never reuse that witness for confidential activity.

## Approval and recovery

- The current key ID is `5e017f96833e0d5599f15dfac6ee6ae5597f325e30523350876dbd42681827d0`. The executable pins this key. Registration requires the configured governance authorization. An arbitrary replacement cannot be enabled by registering another key.
- Both signatures in this deployment are controlled by one operator. For real value require independent custodians, externally reviewed binaries and policy, review of the public setup and a security audit of the circuit, shared verifier, contract and settlement integration. BN254 has a lower security margin than 128 bits. This release is Testnet only.
- For a change, review the new circuit and setup artifacts together. Rebuild and compare the new executable, test refusal of the wrong key, rehearse rollback, then authorize a new deployment or governed upgrade. Register the approved key, issue matching grants and distribute the independently approved policy before enabling checkout. Verify a fresh purchase offline.
- If pins or behavior diverge, stop new orders. Restore the last reviewed compatible frontend and backend together, verify the on-chain executable and key, then recheck readiness before resuming. An app rollback cannot undo settlement. Preserve pending order identities and evidence. Never move a paid order to another contract or resubmit it as a recovery step.
