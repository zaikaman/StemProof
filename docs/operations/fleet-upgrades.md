# Governed checkout upgrades

## Verify the rehearsal

Run from a full clone on Windows with the [pinned tools](../build/toolchain.md) and locked workspace dependencies. Prepare the archived Cargo cache once while connected. The second command works offline and is mandatory in Windows CI.

```powershell
./scripts/migrate-fleet.ps1 -PrepareHistory
./scripts/migrate-fleet.ps1 -DryRun
```

The rehearsal builds the single frozen upgradeable v4 checkout binary (`--features v4`, pin `V4_UNIFIED_WASM` = `88c94ea22e54eed12efaff605e7ac0c49fd7d917258c8700ceb61dac66e60449`), which combines hybrid PQ, multi-asset allowlist, CAP-84 muxed payees, smart-account payers, ERC-7984 confidential mode 1, ZK compliance mode 2 (multi-VK governance registry), and CAP-85/86 governed upgrades in one ABI. To produce a distinct target code hash with identical ABI and bytecode, the rehearsal appends a standard WebAssembly custom section (`stemproof_upgrade_rev = v4-next`). Neither build changes the existing deployed epochs. A disposable Protocol 30 Soroban host tests both a single-instance `FleetAdmin::Governance` upgrade and a root-plus-two-member `FleetAdmin::Council` fleet, registers ML-DSA-44 keys with proof of possession, registers ZK verifying keys, and settles orders. The harness signs the migration authorizations with two test accounts. It compares the full ledger on refusal, checks schema and resolved executable on every instance, reads back every marker, PQ key and ZK verifying key, and retries each purchase to require error 5. Inspect `target/fleet/before.json` and `after.json`. The script compares the historical entries including TTL. Success also requires identical offline CLI reports for both archived deliveries.

The historical Testnet evidence below was deployed from commit `4a34e81` (`prior` `cdf9877f...` -> `target` `665ddd41...`). The command `node scripts/fleet-snapshot.mjs` inspects those records read-only. The previous smart-account checkout (`CDEJU4...`) predates unified `v4` and cannot be upgraded in place via `migrate_fleet`. The [active catalog](../../packages/stellar/src/deployment.ts) uses a separate unified deployment (`CC3EIJ...`).

## Testnet evidence

One operator controlled both temporary Testnet accounts on 27 December 2026. The [public plan](fleet-testnet.json) lists the three contract IDs, both account addresses, reviewed hashes and complete inventory of this isolated fleet. The [upgrade](https://stellar.expert/explorer/testnet/tx/fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b) settled at ledger **6464265**, with a budget of 3,324,372 instructions and a fee of 14,163 Testnet stroops. All three instances advanced from 4 to 5. All three order and three PQ records matched their preflight XDR. Each replay simulation returned `AlreadySettled`. The rollback drill ran only on the disposable host.

| Instance | PQ registration | Settlement |
| --- | --- | --- |
| [Root deployment](https://stellar.expert/explorer/testnet/tx/9deeaee1d5d6b2420adb17d0ca7691433b25ff908df1e7ecd3d17c065faa5d18) | [Root key](https://stellar.expert/explorer/testnet/tx/04643afed7b29b01ea78da6f43a52b2a6fe8dacf4ece990f110d6a6ec96241df) | [Root order](https://stellar.expert/explorer/testnet/tx/b10a1a085a488e76d7a1188d8ab4655bfa01e35b279c167da2200ac86e8bdad7) |
| Member 0 | [Key 0](https://stellar.expert/explorer/testnet/tx/f7464200a9f721d4e947288fb49a20c0a476fa0bd510be6d4679cb4007a476aa) | [Order 0](https://stellar.expert/explorer/testnet/tx/d75936858f3eec49f60853e67ef1778653af52a06e810fb37855e0b14d1f3312) |
| Member 1 | [Key 1](https://stellar.expert/explorer/testnet/tx/50b007aaaa7cc7f2a74a6368992ab85da1980d80fceb31794db74f4678a439f0) | [Order 1](https://stellar.expert/explorer/testnet/tx/ba15368e2494e14c2e882116d50bbd1a6273580fa7e0b5108cecfed816f38197) |

While Testnet retains this deployment, inspect its post-upgrade storage without signing. A reset, expired entry, changed profile or mismatching record stops the check.

```powershell
$file = 'docs/operations/fleet-testnet.json'
$p = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
node scripts/fleet-snapshot.mjs $file after $p.prior $p.target
```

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

Retain each original WAV, sidecar, independent brief, transaction certificate, exact policy bytes, validator TOML, verifier revision, locks and checksums together in immutable storage. Authenticate the trust inputs separately. Keep ledger windows disjoint across code changes. The epoch label alone cannot authenticate a reset. The policy/1 quote-format delivery uses its original verifier from revision `2b344bc74a249ac3324a8e5f7f05c99303451391`. Policy/2 uses the current verifier. Neither delivery depends on the live registry. Preserve the original snapshots when issuing a new deployment policy.
