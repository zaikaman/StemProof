# US3 acceptance · master delivery

> Historical acceptance record for the 15 December 2026 implementation. Its service test file was removed during later changes. Use the current [workspace service guide](../../apps/workspace-service/README.md) and [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for runnable instructions.

On 15 December 2026 the working tree on main based on `bd26b66` reproduced the 15-second testnet original for purchase A. The operator approved one local signature with the separate protected demo editor key. The signing run used the original recipe, master, purchase and receipt for ledger 6249523. No payment, wallet authorization, network submission or publication took place. All three instruments and agreements belong to the [cleared demonstration](../../fixtures/audio/README.md).

## What the run checked

The native CLI first reviewed A with the independent trust files and brief. The [operator tool](../../scripts/fixtures/deliver.mjs) checked the fixture hashes, reimported the mono WAVs, rendered with the studio WASM renderer and compared the edition digest to the independent review. Before signing, the normalized private writer reproduced A exactly. The protected editor signed the same digest once. The resulting Ed25519 signature matched the saved signature. All three outputs came from the same checked delivery bindings used in Studio.

| Evidence | Observed |
|---|---|
| Testnet transaction | `3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5` |
| Order digest | `98e59e42438097493e1170c31c945e58768f19c07ba89743a21e8de93f32ee84` |
| Original edition | `8b1cbf87d84e2cec4093264aa5f80ed63202eedf560f2ce8ff861d77a6ee6671` |
| Domain-separated stereo digest | `9045c001927a8db95600517e9f230c5a74de77f5081cd71ed50ccd24f037dbbc` |
| Decoded PCM SHA-256 | `d47ffeed50f95030455098a997b8ef69b81d71eee4e54971bcc844e35470219f` |

| File | Bytes | SHA-256 |
|---|---:|---|
| [Private A](../../fixtures/masters/a.wav) | 7,386,314 | `5100c07adced2c2e125143e5159a5f2be9ac4034098a1f2cead0c091473dcb46` |
| [Listening WAV](../../fixtures/masters/stripped.wav) | 2,880,044 | `6fff239b3ad95b343a08a6bce9002b0c76738eb4e99a824a7f6832ecf844b4d7` |
| [Backup](../../fixtures/masters/a.stpf) | 4,506,262 | `376bd23ed9497be5c77e66dc1068f140c978e5067e33c043aa7c1f31c0c50538` |

The listening WAV contains only PCM format and data. Its 720,000 stereo frames match the private file. The backup is the exact embedded evidence payload without the chunk wrapper. It includes all three source recordings, agreements, signatures and payment evidence. These artifacts are indexed in [fixtures/index.json](../../fixtures/index.json). All 26 hashes matched. No key material or recovery journals are included.

## Playback and independent review

Both players ran locally with muted output on Windows. FFplay 8.0 exited 0 at EOF after 15.16 seconds for private A and 15.13 seconds for the listening copy. Windows PresentationCore MediaPlayer recognized audio, reported 15 seconds and reached position 15 in both files. FFmpeg decoded both to the PCM hash above. These are automated playback and sample checks. They do not measure subjective quality or substitute for independent reviewer trials.

The cold standalone verifier ran from disk in a separate Playwright page with HTTP and WebSocket requests blocked. The downloaded listening file and backup passed with brief A. Switching to brief B failed. The native verifier returned exit 0 with BACKUP_MATCH for A and its backup, exit 0 with BACKUP_USED for stripped plus A, and exit 1 with BACKUP_CONFLICT for private B plus A. Identical stripped audio cannot identify the purchase without independent context.

The four distribution and handoff combinations were checked independently at the rights boundary. A signed grant with handoff withheld allows finished distribution alone in the local signature suite. In the paid browser replay, changing only the requested recipient disabled private WAV and backup while the listening download still matched A. The wrong campaign disabled all three. Changing signed terms cannot produce a second valid purchase. No additional restricted payment was attempted.

The separate browser run used existing signatures and reproduced all three files byte for byte. The browser key path was tested with disposable encrypted keys, including unrelated keys and stale confirmation. The real editor stayed in its original Windows protected store. The operator run did not exercise that key through the browser passphrase form.

## Repeat without signing

After `pnpm build`, use PowerShell from the project root. Choose a new output directory each time. Running without a digest uses existing signatures only.

~~~powershell
$out = Join-Path (Resolve-Path .) ('.local/replay-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force .local | Out-Null
node scripts/fixtures/deliver.mjs $out
$inputs = @('--brief','fixtures/briefs/a.json','--policy','fixtures/trust/policy.json','--validators','fixtures/trust/validators.toml','--json')
& ./dist/stemproof.exe verify "$out/a.wav" @inputs
& ./dist/stemproof.exe verify "$out/stripped.wav" --backup "$out/a.stpf" @inputs
& ./dist/stemproof.exe verify fixtures/masters/b.wav --backup "$out/a.stpf" @inputs
pnpm exec playwright test studio.spec.ts delivery.spec.ts project.spec.ts
~~~

The three expected exit codes are 0, 0 and 1. Supplying a second argument to the operator tool requests a fresh signature for the reviewed digest and requires a new explicit authorization. The operator must check the independently reviewed digest and confirm control of the local editor key first. Never pass a private key or passphrase to this tool.

## Full Orbit Phase 8 delivery on 15 December 2026

**Local SC-04 passed in that revision.** The run used `pnpm build` and the then-current workspace service test suite on Windows with Docker. It used disposable PostgreSQL, a temporary object directory and isolated authenticated Chromium profiles. Requests went to the in-process service. No external sign-in, mail, hosted bucket or new payment was involved.

1. Restore historical A, attach all three recordings and reopen its signed private WAV against independent brief A. Share to a project reviewer, matching the recipient ID and OpenPGP fingerprint. The client decrypted the file, supplied policy, validators and A, then approved the review. At 375 px the page fit without horizontal scrolling.
2. The private download equaled A byte for byte. A fresh offline Chromium context opened the downloaded review kit and WAV with the independent brief and returned Pass. A six-second request reached the sender. Switching to B showed a conflict and matched transfers, removed the private download and cleared approval. Switching back required approval again.
3. Revoke in Team. The recipient inbox had no active transfer. Service requests for an unrelated client, absent or wrong edition, unknown object, expired grant and revocation during storage read returned 403. A deleted session could no longer retrieve. Only actor, parcel, timestamp and outcome appeared in the access log. A request for 169 hours failed validation.
4. A listening WAV alone reported missing evidence. Supplying its matching backup, and separately opening the backup with the matching WAV, enabled the corresponding byte-identical downloads. A modified grant denying handoff suppressed private PDF and agreement originals. The Studio tests also checked a solo against two silent recordings, changed sources and a wrong recipient. Run `pnpm exec playwright test delivery.spec.ts recut-denied.spec.ts report.spec.ts` and `pnpm exec vitest run apps/studio/src/export/eligibility.test.ts`.

**Judging impact.** Working product and market fit can be checked by changing the brief before delivery and requesting a correction. Innovation is visible in the unchanged payment result. The in-flight denial and permission tests make the privacy boundary auditable for code quality. The tradeoff is that the service cannot inspect encrypted content. The sender must independently authenticate the recipient, and revocation cannot recall a copy already retrieved. No participant study was conducted here. See the [recut and device record](us4.md#full-orbit-phase-8-reproduction-on-15-december-2026).
