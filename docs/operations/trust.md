# Independent review inputs

Get release SHA-256 values from the authenticated publisher over a separate known channel. Compare Get-FileHash before extracting, then verify each archive manifest. A second download from the same untrusted link cannot authenticate the first. Obtain campaign, recipient and time independently from the client. Confirm the checkout code hash, constructor, native SAC, passphrase and ledger coverage against a separately inspected deployment. Check reset history, validator membership and thresholds with the operators. The [historical profile](../../fixtures/trust/profiles.md) is for replay only.

An independent reviewer obtains each full public key, role and payout directly from its owner. Compare all digits over a separate authenticated channel. Record team-controlled participants as such. The [v1 inputs](../../specs/verify-music-licenses/contracts/review.md) use separate deployment and roster files. Use a fresh policy ID, UTC issue time and a bounded ledger interval. Never derive trusted inputs from a package or offer.

Run these commands with client-provided variables and new output paths. The [local enrollment check](../../scripts/check-enrollment.ps1) exercises the same commands using the independently retained historical roster and deployment on 15 December 2026. Its output passed A. For new projects substitute the reviewed session records.

~~~powershell
./dist/stemproof.exe brief create --campaign $campaign --recipient $recipient --label $label --use-code 1 --use-at $utcSeconds --out client.json
./dist/stemproof.exe policy enroll --deployment deployment.json --roster roster.json --validators validators.toml --out enrolled.json
./dist/stemproof.exe policy check --policy enrolled.json --validators validators.toml
~~~

Distribute hashes independently. Keep every historical snapshot immutable. Rotate compromised or replaced keys into a new policy and stop new approvals with the old key. After reset enroll a distinct epoch and verify deployment again. An offline pass cannot detect later revocation. A lost editor key prevents new signatures under that grant. Recover only from its owner's encrypted backup or negotiate new approvals. Missing or untrusted evidence prevents clearance. Ask for the original proof or reconstruct it from saved metadata using the [collector recovery procedure](collector.md).
