# US4 acceptance · offline recuts

15 December 2026, Windows x64, working tree on `main` based on `b3911e5`. T233–T248 passed. **T249 closed by user acceptance of the local checks.** The user waived the two independent reviewer runs for Phase 6. The independent reviewer portion of SC-004 remains unverified. The browser runs here used fresh offline Chromium contexts with service workers blocked. The computer itself remained connected.

## Operator run · T247

The operator authorized two editions under the [separate pilot purchase](us2.md#t193-evidence). The Phase 4 checkout supplied the fresh controlled testnet participants, independent editor key, three paid sources and collected receipt. No new transaction was needed. The pilot brief used the operator-approved campaign and recipient from that session and 1 January 2027 at 00:00 UTC. This was a controlled rehearsal without an external client.

| Field | Observed |
|---|---|
| Pilot transaction | `deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76` |
| Ledger and close time | 6255763 · 2026-12-15 02:41:08 UTC (`1797302468`) |
| Acceptance deadline | 1801440000 UTC seconds, later than the ledger close and earlier than the requested use |
| Order | `19c60a51716ebee6e1f97ef87c68775ed3a12ae2d4cc7ea898a0f76cb475da9d` |
| Original | `83ffcd49bd0b7538788bc4d1231f7b469fe6b923e878d3e6461149828c39eeba` |
| First six seconds | `bac56030a105f4c61003e06da18f01f936fe5e7f61614363b6cb9c957c995b02` |

A local operator harness checked the order and sources, rendered and signed the original through Studio's delivery code, and opened the private WAV in the offline editor. The harness compared the full proposed digest before providing the separately protected encrypted editor file and passphrase to the signing form. The uninterrupted browser run unlocked, signed, exported private WAV, backup and listening WAV, and reopened both editions in separate standalone verifier pages. The original stayed byte-identical. The original receipt bytes, purchase time and transaction matched for both editions and for the restored listening WAV. Native CLI exit was 0 for each edition.

The exclusive end of the use period, changed recipient and changed campaign all blocked delivery. Network, WebSocket, wallet and IndexedDB monitors recorded zero attempts. The pilot files stayed outside the checkout. The later UI change to reject invalid frame entry was tested without signing again. The final extracted studio reproduced both approved cut digests. The live payment and the offline signing sessions happened separately.

## Immutable demo replay · T233–T246 and T248

One separately approved local signature from the Windows-protected demo editor produced [recut.wav](../../fixtures/masters/recut.wav) from [A](../../fixtures/masters/a.wav). The [cleared cue](../../fixtures/audio/README.md) starts with three complete bars. The cut uses frames [0, 288000) at 48000 Hz. The [index](../../fixtures/index.json) records its parent, sample and file hashes, verified context and normalized findings. No private key, pilot package or recovery journal was added to the kit.

| Value | Original A | Recut |
|---|---|---|
| Frames | 720000 | 288000 |
| Edition | `8b1cbf87d84e2cec4093264aa5f80ed63202eedf560f2ce8ff861d77a6ee6671` | `7a4230eab82f839072a7091e0b974a38ffe4d5bed1f0fdbaf2842faafdb957a2` |
| PCM SHA-256 | `d47ffeed50f95030455098a997b8ef69b81d71eee4e54971bcc844e35470219f` | `1ed54abde22899f92f00cb8ecfa3c900923cc7d1ebe7cb57442e1217757b5e8d` |
| Signed stereo digest | `9045c001927a8db95600517e9f230c5a74de77f5081cd71ed50ccd24f037dbbc` | `3c8a8c51f6bae61dcf023d2de172ba9834be1e19d555c2fc152d1bdd9153ef68` |
| Muted FFplay, elapsed | 15.16 s, exit 0 | 6.20 s, exit 0 |
| Muted Windows PresentationCore MediaPlayer | 15 s, reached end | 6 s, reached end |

Both reviews reported ledger 6249523, purchase time 1797271268 and transaction `3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5`. All 18 findings per file passed. Structure used EMBEDDED, audio PCM_MATCH, four identities PASS, three pairs of CONSENT_VALID and TERMS_MATCH, editor EDITION_VALID, SCOPE_MATCH and three PERMISSIONS_MATCH, and settlement TRANSFERS_MATCH. Native and WASM reports matched completely. The CLI passed A again in an isolated folder with no recut. FFmpeg decoded both files to the PCM hashes above.

The immutable replay compares the real receipt, grants, source bytes and samples. Separate disposable-key tests exercise signed restrictions without claiming settlement. Browser denials include a policy-recognized editor absent from the grants, changed brief fields and altered permissions. The altered grants correctly fail the commitment check as well. No new restricted testnet purchase was made.

## Reproduce the local checks

Run from the repository root after the current [install and build](../../specs/verify-music-licenses/quickstart.md#install-and-build) steps.

~~~powershell
pnpm build
cargo test --offline --locked -p stemproof-verification --test recut --test permissions
pnpm exec vitest run apps/studio/src/recut tests/parity/review.test.ts
pnpm exec playwright test recut
./scripts/pack-phase6.ps1
~~~

The pack script extracts its two archives and checks the files before writing `dist/phase6/local-review.json`. For the 15 December run, SHA-256 was `3207f0f8d13a5d328f69dcb4a341db42d75c26e3fd9444e94af7f897627c9b91` for `StemProof-Review.zip` and `08fdd09a24eedf07f1dd5ffe113f62adf860f832ae7ff2f03b2f0374dadd39dd` for `StemProof-Inputs.zip`. Repacking can change ZIP timestamps and hashes. Use the hashes printed for the actual archives transferred.

For an optional independent rerun, use the [reviewer instructions](phase6-review.md) on disconnected devices. Save each reviewer's date, device, browser, player results, sample hashes and normalized findings. Compare the records across reviewers. Automated playback did not assess sound quality and does not count as either independent reviewer.

## Full Orbit Phase 8 reproduction on 15 December 2026

**T073 remains open for two disconnected machines.** One Windows host ran the CLI, network-blocked browser checks and both muted players. These measurements cover playback to completion and decoded samples. They do not assess listening quality.

| Check | Private A | Signed six-second recut |
|---|---|---|
| CLI and separate offline Chromium reviews with brief A | Pass | Pass |
| Edition digest | `8b1cbf87d84e2cec4093264aa5f80ed63202eedf560f2ce8ff861d77a6ee6671` | `7a4230eab82f839072a7091e0b974a38ffe4d5bed1f0fdbaf2842faafdb957a2` |
| Decoded PCM16LE SHA-256 | `d47ffeed50f95030455098a997b8ef69b81d71eee4e54971bcc844e35470219f` | `1ed54abde22899f92f00cb8ecfa3c900923cc7d1ebe7cb57442e1217757b5e8d` |
| FFplay elapsed and exit | 15.78 s, exit 0 | 6.21 s, exit 0 |
| PresentationCore MediaPlayer audio, position and duration | Yes, 15 of 15 s | Yes, 6 of 6 s |

Both files replayed Stellar testnet ledger 6249523, transaction `3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5`. The order and three payouts matched. The existing authorized editor signature covers the new edition. No new signature against this purchase or live transaction was attempted. An unrelated editor key, changed grants and out-of-scope use produced no export. A revision request confers no new approval.

~~~powershell
pnpm exec playwright test delivery.spec.ts recut.spec.ts recut-denied.spec.ts
foreach ($name in 'a','recut') {
    $wav = "fixtures/masters/$name.wav"
    ./dist/stemproof.exe verify $wav --policy fixtures/trust/policy.json --validators fixtures/trust/validators.toml --brief fixtures/briefs/a.json --json
    ffplay -nodisp -autoexit -volume 0 $wav
    ffmpeg -v error -i $wav -map 0:a -c:a pcm_s16le -f hash -hash sha256 -
}
~~~

For the outstanding cross-machine comparison, follow the [disconnected reviewer instructions](phase6-review.md) with the same authenticated build on each device. Record the player versions, edition digests, payment findings and decoded hashes for each run. See [recipient checks](us3.md#full-orbit-phase-8-delivery-on-15-december-2026).
