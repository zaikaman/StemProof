# Offline rehearsal

![Disconnected verifier with the Northstar Winter brief. Master B passes. Master A fails Campaign and rights while its audio, signatures and Stellar settlement pass.](../demo/winter-offline.png)

*With Winter selected, open **Checks** for Master A. Only the campaign fails. Select Master B to see the file the editor can deliver.*

## Verify a delivery from PowerShell

After the [source build](local-build-and-hosting.md#windows-x64-source-build), run these checks from the repository root. Verify A against Spring and Winter, then B against Spring and Winter. Expect exit codes **0, 1, 1, 0**. The two mismatches are intentional.

~~~powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/b.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/b.json @trust --json
~~~

In the `stemproof/review/1` JSON, inspect `overall`, then `findings` for each check. Compare `context.masterDigest`, `context.editionDigest`, `context.txHash` and `context.transfers` across masters. Both A and B have the following [stereo PCM digest](../../crates/audio/src/pcm.rs).

~~~text
26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89
~~~

That digest covers the audio format domain, frame count and samples. The complete WAV files differ because they carry different evidence. Selected fields from the native reports with the Spring brief:

| Master | `context.editionDigest` | `overall` | Selected reasons from `findings` |
| --- | --- | --- | --- |
| A | `4215e8e11de76691e03fda2fc230d5344e4e658af0f906c69ffd10cbb241989f` | `pass` | `PCM_MATCH`, `EDITION_VALID`, `SCOPE_MATCH`, `TRANSFERS_MATCH` |
| B | `65cd58eaf9b94400b275276d2b750cf590699982502e9ef67cf28e2d019d95e3` | `fail` | `PCM_MATCH`, `EDITION_VALID`, `CAMPAIGN_MISMATCH`, `TRANSFERS_MATCH` |

On Master B, the scope check flags all three recordings. The signatures, edit permissions and payouts still pass. With the Winter brief the same file passes. Each master keeps its own edition digest and transaction hash across both checks.

| Try this file with the Spring brief | Result | What to inspect |
| --- | --- | --- |
| [`masters/a.wav`](../../fixtures/masters/a.wav) | Pass · 0 | `PCM_MATCH`, `SCOPE_MATCH` and `TRANSFERS_MATCH` |
| [`masters/b.wav`](../../fixtures/masters/b.wav) | Fail · 1 | `CAMPAIGN_MISMATCH` alongside `TRANSFERS_MATCH` |
| [`tampered/sample.wav`](../../fixtures/tampered/sample.wav) | Fail · 1 | `PCM_MISMATCH` at frame 1, channel 0. Payment still passes. |
| [`tampered/receipt.wav`](../../fixtures/tampered/receipt.wav) | Fail · 1 | `WRONG_ORDER` despite matching audio |
| [`masters/stripped.wav`](../../fixtures/masters/stripped.wav) | Unknown · 2 | `EVIDENCE_MISSING`. The samples alone cannot identify the purchase. |
| Same file with [`a.stpf`](../../fixtures/masters/a.stpf) | Pass · 0 | `BACKUP_USED`. The supplied backup establishes which purchase was checked. |
| [`masters/recut.wav`](../../fixtures/masters/recut.wav) | Pass · 0 | Six seconds, a different signed edition and the original Spring payment |

~~~powershell
./dist/stemproof.exe verify fixtures/masters/stripped.wav --backup fixtures/masters/a.stpf --brief fixtures/briefs/a.json @trust --json
./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust
~~~

The [rehearsal script](../../scripts/rehearse-phase2.ps1) asserts the payouts, both campaign directions, swapped proofs, a changed sample, reordered events and an incorrect network. For automation, treat **only exit 0** as a pass. Exit 1 means a contradiction or malformed data, 2 means incomplete evidence, and 3 means a usage or I/O error.

## Inspect an archived proof directly

~~~powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe proof fixtures/receipts/a/order.json --proof fixtures/receipts/a/proof.json @trust
~~~

Compare the returned `transfers` with the Spring payout table (`2, 3, 4` test XLM). Substitute `fixtures/receipts/b/proof.json` while keeping order A. The CLI rejects the pairing with `WRONG_ORDER` even though all three payees and amounts agree.

## Check a multitrack purchase and an exact cut

~~~powershell
pnpm demo:arrangement
~~~

The [replay](../../scripts/fixtures/replay-arrangement.mjs) rebuilds a five-clip mix from three mono recordings and one stereo recording. It checks the [archived purchase](../../fixtures/receipts/arrangement), prints four transfers to three wallets and compares native and WebAssembly reports. It also tests a changed sample, missing or damaged evidence and a different campaign.

Open `dist/product/offline/verifier.html`. From `dist/arrangement` load `master.wav`, `master.stpf`, `policy.json` and `validators.toml`. Try the generated client briefs one at a time.

| Brief | Client instruction | Expected result |
| --- | --- | --- |
| `rehearsal-pass.json` | Deliver this approved edition at its exact length | Pass |
| `rehearsal-fail.json` | Deliver it one frame shorter | Fail |
| `rehearsal-unknown.json` | Require the latest online decision | Unknown offline |

The payment passes in all three cases. At 48 kHz, even a one-frame duration discrepancy is enough to fail an exact delivery instruction.
