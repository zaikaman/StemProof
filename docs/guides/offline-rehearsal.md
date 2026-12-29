# Offline rehearsal

Use [the walkthrough](../demo/rehearsal.md) to download and open the verifier. With Winter selected, open **Checks** for Master A. The campaign fails while payment passes. Select Master B for the matching delivery.

## Verify from PowerShell

After [building from source](../release/testing.md), run from the repository root.

```powershell
$trust = @('--policy','fixtures/orbit/trust/policy.json','--validators','fixtures/trust/validators.toml','--json')
$files = 'fixtures/orbit/masters'
$spring = 'fixtures/orbit/briefs/a.json'
$winter = 'fixtures/orbit/briefs/b.json'
./dist/stemproof.exe verify "$files/a.wav" --brief $spring @trust
./dist/stemproof.exe verify "$files/b.wav" --brief $spring @trust
./dist/stemproof.exe verify "$files/b.wav" --brief $winter @trust
./dist/stemproof.exe verify "$files/recut.wav" --brief $spring @trust
./dist/stemproof.exe verify "$files/stripped.wav" --brief $spring @trust
./dist/stemproof.exe verify "$files/stripped.wav" --backup "$files/a.stpf" --brief $spring @trust
```

| File and brief | Expected result | What to inspect |
| --- | --- | --- |
| A, Spring | Pass | Three matched transfers at ledger 6498893 |
| B, Spring | Fail | `CAMPAIGN_MISMATCH` and successful settlement |
| B, Winter | Pass | Same audio digest as A and a distinct transaction |
| Recut, Spring | Pass | Six seconds under the same Spring purchase |
| Stripped, Spring | Unknown | Audio alone cannot identify the purchase |
| Stripped plus A backup, Spring | Pass | The backup supplies matching evidence |

Exit 0 means pass, 1 means fail, 2 means incomplete evidence and 3 means usage or I/O error. Only accept exit 0 in automated intake. Use the JSON findings to explain each decision. Keep a copy of the client brief and the independently trusted policy and validator set.

[Trace the Spring transfers](../release/spring-trace.md) · [Check the private PLONK receipts](../acceptance/zk-compliance.md) · [Approve a six-second cut](commercial-editions.md)
