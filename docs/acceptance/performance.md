# Offline performance • 1 January 2027

Windows x64 desktop, Core i5-14400F, 32 GiB, Chromium 160.0.8195.19. Local working tree on `main`. Run `pnpm build` and `node tests/bench/offline.ts`. One fresh context per run. Timings in ms include browser automation and waiting for the visible verdict. Cold means first file navigation through the file input becoming available. The host OS cache was not flushed. The edit measure is the selection change through two animation frames, excluding background audio rendering.

| Measurement | Initial (15 Dec 2026) | Direct WASM byte decode (15 Dec 2026) | Streaming diff + compact RIFF + zero-copy audio + stripped WASM (1 Jan 2027) |
|---|---|---|---|
| Cold page | 507 | 393 | 381 |
| First A | 865 | 248 | 362 |
| Five subsequent A reviews | 838, 840, 840, 838, 853 | 204, 217, 201, 218, 217 | 124, 125, 114, 122, 125 |
| Four A/B brief switches | 532, 543, 530, 525 | 1211, 422, 541, 1166 | 249, 232, 233, 232 |
| Two 40 MiB / 96 MiB WAVs, including first single review | 1158 | 1722 | 462 |
| Reset during maximum input | 44 | 77 | 77 |
| Five visible edits | 14, 27, 29, 29, 29 | 32, 30, 29, 30, 26 | 29, 24, 26, 27, 26 |
| Renderer peak MiB, single / comparison / maximum | 292.7 / 338.8 / 396.1 | 237.1 / 282.3 / 346 | **216.6 / 239.9 / 250.3** |

All three targets passed here: the 3 second warmed target, the 100 ms edit target, and the **256 MiB** renderer peak target across single review (**216.6 MiB**), A/B comparison (**239.9 MiB**), and maximum 96 MiB container (**250.3 MiB**). Three consecutive `node tests/bench/offline.ts` runs measured `213.7–216.6` / `235.7–243.4` / `246.4–250.3` MiB. The measurement sums Windows renderer process peak working sets including browser overhead, with peaks that need not coincide. It excludes GPU and browser processes. The maximum container adds an ignored RIFF chunk to a signed 15-second master (96 MiB total in the current `tests/bench/offline.ts` script). Rust boundary tests separately cover 30-second PCM. Reset cleared both results and left zero review workers. Worker termination releases the WASM heap. The OS may retain pages.

What changed (all client-side; no contract changes or redeployments required):

- `crates/audio` + `crates/verification`: replaced full-mix allocation during `MASTER_MISMATCH` / `PCM_MISMATCH` differential diagnostics with bounded-scratch streaming `analyze_streaming` over `Arrangement::stream_range` and `render::stream_range`.
- `crates/wasm` + `scripts/build-bindings.ps1`: added `peekContainer`, `reviewBatch` (hashes paired `.stpf` backups inside the single WASM pass), and streaming `Sha256Hasher` for orphan backup deduplication; passed `--remove-name-section --remove-producers-section` to `wasm-bindgen`, shrinking `generated/stemproof_bg.wasm` from `2.34 MiB` to `1.76 MiB`.
- `packages/ui` + `apps/verifier`: excluded the 5.98 MiB `notosanssc.woff` CJK font from offline single-file HTML builds (`pdfCjkFontOffline.ts`; CJK falls back to `U+XXXX` escapes in offline `ProductionSummary` PDFs while the hosted site keeps full CJK rendering), decoded the inline WASM data URL in 64 KiB chunks (`wasmOffline.ts`), streamed past ignored RIFF chunks into compact buffers (`readWavForReview`), returned aligned zero-copy `Int16Array` playback views (`samples`), avoided re-verifying an untouched sibling slot when adding the second mix (`session.ts`), and eliminated full re-verification / file-slice churn during batch backup lookup (`Batch.tsx`). `dist/verifier.html` shrank from `13.35 MiB` to `4.66 MiB`.

The [original A/B archive waits](../build/hour-36.md) were 302 and 213 seconds, including polling. No live archive requests during these measurements. Repeat on the intended presentation laptop.
