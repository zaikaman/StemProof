# Offline performance • 15 December 2026

Windows x64 desktop, Core i5-14400F, 32 GiB, Chromium 160.0.8195.19. Local working tree from ddc4c1d. Run `pnpm build` and `node tests/bench/offline.ts`. One fresh context per run. Timings in ms include browser automation and waiting for the visible verdict. Cold means first file navigation through the file input becoming available. The host OS cache was not flushed. The edit measure is the selection change through two animation frames, excluding background audio rendering.

| Measurement | Initial | After decoding WASM directly into a byte array |
|---|---|---|
| Cold page | 507 | 393 |
| First A | 865 | 248 |
| Five subsequent A reviews | 838, 840, 840, 838, 853 | 204, 217, 201, 218, 217 |
| Four A/B brief switches | 532, 543, 530, 525 | 1211, 422, 541, 1166 |
| Two 40 MiB WAVs, including first single review | 1158 | 1722 |
| Reset during maximum input | 44 | 77 |
| Five visible edits | 14, 27, 29, 29, 29 | 32, 30, 29, 30, 26 |
| Renderer peak MiB, single / comparison / maximum | 292.7 / 338.8 / 396.1 | 237.1 / 282.3 / 346 |

The 3 second warmed and 100 ms edit targets passed here. The 256 MiB goal remains unmet for comparisons and maximum containers. The measurement sums Windows renderer process peak working sets including browser overhead, with peaks that need not coincide. It excludes GPU and browser processes. The maximum container adds an ignored RIFF chunk to a signed 15-second master. Rust boundary tests separately cover 30-second PCM. Reset cleared both results and left zero review workers. Worker termination releases the WASM heap. The OS may retain pages.

The [original A/B archive waits](../build/hour-36.md) were 302 and 213 seconds, including polling. No live archive requests during these measurements. Repeat on the intended presentation laptop.
