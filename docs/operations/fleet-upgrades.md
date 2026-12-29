# Governed checkout upgrades

## Verify the rehearsal

Run from a full clone on Windows with the [pinned tools](../build/toolchain.md) and locked workspace dependencies. Prepare the archived Cargo cache once while connected. The second command works offline and is mandatory in Windows CI.

```powershell
./scripts/migrate-fleet.ps1 -PrepareHistory
./scripts/migrate-fleet.ps1 -DryRun
```

The rehearsal builds the current `--features plonk` checkout and verifies the optimized WASM against `V4_UNIFIED_WASM`. It tests two-signature upgrades and a root with two members in a disposable Protocol 30 ledger. The target adds a custom section to exercise a real hash change. Check the preservation of orders, PQ keys, registered verification keys, refusal rollback and replay rejection. The [deployed checkout](../release/deployments.md) uses direct governance. The rehearsal sends no Testnet upgrade transaction.

## Governance and storage

- Only new `fleet` deployments opt in. Existing fixed-code checkouts have no migration entrypoint. Deploy the prior WASM as a direct instance with the verified native and USDC SACs and `Council(first, second, count)`. The council must be two distinct classic accounts. Provision independently controlled signers for operational use. The constructor creates 1–8 members. Simulate the actual count and resource budget before deployment. Use `None` on a direct deployment for a permanent freeze. Never enroll a frozen checkout via someone else's updatable executable reference.
- The root requires **2 of 2** account authorizations for the exact target hash and migration data. The latter is a big-endian u32 current schema followed by the current 32-byte WASM hash. A member accepts only a call authorized by the root. Its address derives from the root and member index. Each instance stores its own schema. No operator can add members after deployment.
- The root migrates every member under the prior code, changes its [CAP-85 executable reference](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md) and switches its own code in one transaction. Historical `Order` maps and `PqKey` bytes retain their original encodings. This migration adds no fields to those values and requires no [CAP-86 sparse map](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0086.md) conversion. Review future decoders against old entries before signing. Governance can authorize arbitrary future code, so authenticated target hashes and code review remain essential.

## Operate a fresh Testnet fleet

1. Pause submissions and drain pending payments. Independently review both optimized WASM files and upload the candidate on Testnet. Verify the deployment, asset addresses, council, asset allowlist and ledger history. Restore archived entries and check TTL margins for code, instances, reference and individual keys.
2. Make a new local plan using the public plan's format. Reconcile it against **all** settlements and registrations for every contract since deployment, including rotated keys. The RPC checks listed keys only. Its simulation must have no historical writes, including to keys outside the inventory. Record the reviewed inventory and its hash separately. Do not use the completed rehearsal plan to send another transaction.
3. Run the preview below. Inspect the target, council and snapshot in `target/fleet`. The approval digest binds the exact plan bytes and ordered XDR records. Reject incomplete inventories, pin differences and unexpected writes. The script supports only the reviewed 4 to 5 transition on Testnet.

```powershell
$plan = '.local/approved-fleet.json'
./scripts/migrate-fleet.ps1 -DryRun -Plan $plan
```

4. After both approvals, supply the digest and local Stellar CLI aliases. The source signs the envelope. The SDK signs the second Soroban authorization using an exportable Testnet identity read through a private CLI pipe. Keep both identities out of CI. This single-machine procedure is for controlled Testnet accounts only. Mainnet requires independently operated signing infrastructure and separate release approval.

```powershell
./scripts/migrate-fleet.ps1 -Execute -Plan $plan -Approval $reviewedDigest -SourceIdentity $firstAlias -SecondIdentity $secondAlias
```

5. Archive the transaction hash, ledger, resource measurements, plan and before/after snapshots. Confirm the resolved code, schema, order markers, key bytes and replay rejection before reopening checkout. Repeat the historical replay. Maintain TTL independently after upgrade.

## Failure and retention

A rejected authorization, stale schema, member failure or missing code reverts the entire invocation. A lost response can also follow success. Keep submissions paused, check the printed transaction hash, compare all instances with the signed plan and wait for a conclusive ledger result. Never retry automatically. Investigate any readback mismatch before resuming.

After a confirmed upgrade, reverting code requires a **new** reviewed migration. Confirm that the previous WASM can interpret every current value and remains uploaded. Prepare a separately reviewed reverse pair of pins, current schema and inventory, rehearse it and obtain fresh signatures. The disposable test restores prior code while incrementing 5 to 6. Never restore an old ledger snapshot over newer purchases or decrement the schema.

Retain each original WAV, sidecar, independent brief, transaction certificate, exact policy bytes, validator TOML, verifier revision, locks and checksums together in immutable storage. Authenticate the trust inputs separately. Keep ledger windows disjoint across code changes. The epoch label alone cannot authenticate a reset. The policy/1 quote-format delivery uses its original verifier from the historical archive revision configured in [`scripts/migrate-fleet.ps1`](../../scripts/migrate-fleet.ps1). Policy/2 uses the current verifier. Neither delivery depends on the live registry. Preserve the original snapshots when issuing a new deployment policy.
