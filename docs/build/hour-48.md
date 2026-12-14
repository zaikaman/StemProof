# Portable proof gate · 2026-12-15 +07:00

**Decision pending.** T056 and T072 require an independent disconnected second PC. The operator deferred this check. Keep UI expansion on hold. All evidence below was collected on the development machine, Windows x64 MSI MS-7D90, main base 5498061 plus Phase 2 working changes. It had network access. The native replay uses local files only.

## T057–071

- cargo test --workspace --offline --locked covered integer rendering, fixed and flexible arrangements, byte-level WAV headers, signed edition mutations, invalid sizes and padding, source and master reproduction, consent and campaign checks. The two independent briefs share the recipient and use 2027-01-01 UTC inside both grant windows.
- node scripts/fixtures/package.ts a and b checked the certified purchase before printing each edition digest. Repeated each command with its reviewed digest as a final argument to sign with the separate demo editor. The native package command checked all findings before writing. Both 720,000-frame mixes have master digest 9045c001927a8db95600517e9f230c5a74de77f5081cd71ed50ccd24f037dbbc. Edition A 8b1cbf87d84e2cec4093264aa5f80ed63202eedf560f2ce8ff861d77a6ee6671 and B 3f38f033a9540d87c77957d98509e4fc86a7d04a1ff8e632a9d9df79dd62e865 bind different transactions and orders.
- node scripts/fixtures/mutate.ts changed one LSB at byte 48 of A and separately substituted B's proof, updating container lengths. Repeated generation preserved the [mutation hashes](../../fixtures/tampered/index.json). node scripts/fixtures/index.mjs recorded the [inventory](../../fixtures/index.json). All 24 file hashes matched.
- At 01:08 +07:00 scripts/pack-phase2.ps1 built the locked debug CLI, packaged and extracted both archives, then ran scripts/rehearse-phase2.ps1 in the fresh directory. Twelve expected results matched. This Windows prototype requires PowerShell 7 for the rehearsal script. No Node, Rust, account or key needed for replay.

| Check | Observed |
|---|---|
| A and B proof audits | Exit 0, three transfers each |
| A with B receipt and B with A receipt | Exit 1, WRONG_ORDER |
| A and B with matching briefs | Exit 0, all six findings PASS |
| A and B with opposite briefs | Exit 1, CAMPAIGN_MISMATCH only |
| Borrowed receipt in WAV | Exit 1, WRONG_ORDER, no payment audit |
| Single sample | Exit 1, PCM_MISMATCH frame 1 channel 0, settlement PASS |
| Changed event order | Exit 1, INVALID_PROOF |
| Public profile against testnet proof | Exit 1, NETWORK_MISMATCH |

## Deferred independent run

Use separately authenticated copies of the Windows kit and trust material. Verify the following SHA-256 values for this build. A rebuild may change archive metadata. Keep the brief independent of the sender.

- StemProof-Windows-x64.zip 28A5060FA6999EB1E19F78B4849C1DED7D3A3DA41A43A5241F7485CFB9F49AAA
- StemProof-testnet-trust.zip BB8A519BC99639350693BE5AD5F1DEB02D20399C5D55309694DED5DC2C792D0C
- stemproof.exe 5E352A90EE782A1358B7ED9D6E8934906A303D3BADC8EF8312300280FB8119A6

Disconnect before opening the kit on the second machine. Extract both archives into one empty folder. Play fixtures/masters/a.wav and b.wav in two ordinary players. From the extracted root run the commands below. Record PC and player versions, time, connectivity, output and the reviewer's go or stop decision. Do not replace missing results with the local run.

~~~powershell
$trustArgs = @('--policy','trust/policy.json','--validators','trust/validators.toml')
./stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trustArgs --json
./stemproof.exe verify fixtures/masters/b.wav --brief fixtures/briefs/a.json @trustArgs --json
./rehearse-phase2.ps1 | Tee-Object -FilePath second-machine.log
~~~

Signatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance.
