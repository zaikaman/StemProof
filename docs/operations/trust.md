# Independent review inputs

Get release SHA-256 values from the authenticated publisher over a separate known channel. Compare Get-FileHash before extracting, then verify each archive manifest. A second download from the same untrusted link cannot authenticate the first. Obtain campaign, recipient and time independently from the client. Confirm the checkout code hash, constructor, native SAC, passphrase and ledger coverage against a separately inspected deployment. Check reset history, validator membership and thresholds with the operators. The [historical profile](../../fixtures/trust/profiles.md) is for replay only.

An independent reviewer obtains each full public key, role and payout directly from its owner. Compare all digits over a separate authenticated channel. Record team-controlled participants as such. The [review contract](../../specs/verify-music-licenses/contracts/review.md) documents the reviewed inputs. Use a fresh policy ID, UTC issue time and a bounded ledger interval. Never derive trusted inputs from a package or offer.

Policy schema `stemproof/policy/2` makes the `signers` roster optional. Without a matching roster entry, [recognition](../../crates/verification/src/identity.rs) passes `WALLET_VERIFIED` when a musician key equals its on-chain payout or an editor key equals the paying wallet, and returns `UNKNOWN_SIGNER` otherwise. Roster entries add display labels and payout checks; they do not establish copyright ownership or replace independent confirmation. The workspace live policy serves an empty roster and relies on wallet-bound recognition. See [trust boundaries](full-orbit-trust.md).

Run these commands with client-provided variables and new output paths. The [local enrollment check](../../scripts/check-enrollment.ps1) exercises policy assembly. For the submission replay use the [Spring and Winter policy](../../fixtures/orbit/trust/policy.json) with the [pinned validators](../../fixtures/trust/validators.toml). For new projects substitute independently reviewed deployment, roster and validator files.

~~~powershell
./dist/stemproof.exe brief create --campaign $campaign --recipient $recipient --label $label --use-code 1 --use-at $utcSeconds --out client.json
./dist/stemproof.exe policy enroll --deployment deployment.json --roster roster.json --validators validators.toml --out enrolled.json
./dist/stemproof.exe policy check --policy enrolled.json --validators validators.toml
~~~

Distribute hashes independently. Keep every historical snapshot immutable. Rotate compromised or replaced keys into a new policy and stop new approvals with the old key. After reset use a distinct epoch and verify the deployment again. An offline pass cannot detect later revocation or a later review decision. A lost editor key prevents new signatures under that grant. Recover only from its owner's encrypted backup or negotiate new approvals. Missing or untrusted evidence prevents clearance. Ask for the original proof or reconstruct it from saved metadata using the [collector recovery procedure](collector.md).
