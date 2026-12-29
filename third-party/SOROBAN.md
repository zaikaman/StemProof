# Soroban security updates

The workspace uses two local Cargo patches until Stellar publishes compatible releases. The SDK's native test utilities require ed25519-dalek 2.x even in SDK 30.1.0. Host 30.0.1 also requires an older ECDSA stack. Updating the lockfile alone cannot satisfy the fixed versions for [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387.html) and [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html).

## Provenance

Both library trees come from the following crates.io archives. Each LICENSE is the Apache 2.0 text from the corresponding Stellar revision.

Library | Upstream revision | Archive SHA-256
--- | --- | ---
[soroban-sdk 30.0.0](https://crates.io/api/v1/crates/soroban-sdk/30.0.0/download) | [414dd7d](https://github.com/stellar/rs-soroban-sdk/tree/414dd7dd95e6798db7d23899f94187017e41077d) | 80af0935fffbfbc58a2ea9ff69ad2922fbc7f5253748f5d8b00803837d6c0bc5
[soroban-env-host 30.0.1](https://crates.io/api/v1/crates/soroban-env-host/30.0.1/download) | [59925c1](https://github.com/stellar/rs-soroban-env/tree/59925c1dd67ab98446a3cfabf02b8bc233a82be6) | e361f8e5c2fab8dd3a9e268330fbf1056555ee2df9016def15f69ef0089aebf9

The copies include library sources, build scripts, normalized manifests, revision metadata, README files and SDK docs. Standalone upstream test and benchmark targets and nested lockfiles are omitted. The root Cargo.lock controls resolution.

## Changes

- Both manifests select ed25519-dalek 3. The host uses curve25519-dalek 5.1, ecdsa 0.17, elliptic-curve, k256 and p256 0.14, and sec1 0.8. Cargo.lock resolves crypto-bigint 0.7.12.
- The host's [signature adapter](soroban-env-host-30.0.1/src/crypto/mod.rs) uses EcdsaCurve and the renamed SEC1 encoding method. The [test helper](soroban-env-host-30.0.1/src/builtin_contracts/testutils.rs) passes 32 bytes from the existing test PRNG to SigningKey::from_bytes. The SDK library source is unchanged.
- The local test host can differ from network execution. Preserve the contract hash checks in [`scripts/build-contract.ps1`](../scripts/build-contract.ps1) and historical Testnet replay. These patches do not update Stellar nodes.

## Retirement

When upstream supports the fixed dependencies, remove both overrides and the corresponding source copies together. Refresh the lockfile and check every resolved version with `cargo tree --workspace --locked -i crypto-bigint` and `cargo tree --workspace --locked -i curve25519-dalek`. Run `node scripts/security.mjs --release`, `pnpm quality`, license verification and both mutation suites. Investigate any contract hash change before accepting the upgrade.
