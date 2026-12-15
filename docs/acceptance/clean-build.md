# Clean source replay • 15 December 2026

Windows x64, PowerShell 7, Rust 1.93.0 MSVC, Node 24.11.1, pnpm 10.22.0, Stellar CLI 30.0.1, wasm-bindgen 0.2.130 and Chromium 160.0.8195.19. Go 1.26.12 and the pinned exnode were checked separately. [Build identity and hashes](../release/checklist.md).

Exported the main working sources and nonignored additions into a new directory with no Git checkout, installed packages, compiled targets, browser profile or project configuration secrets carried over. Used the populated package caches and installed browser. Refreshed changed sources and reran after fixes. The host stayed connected. Cargo used offline mode, browser review used isolated offline contexts, and collector tests used local fixtures and loopback. Signing tests generated ephemeral keys. Replaying A, B and the pre-signed recut required no account, signing key, RPC request or new payment.

| Check | Workspace | Source export |
|---|---|---|
| Locked install | Existing setup | pnpm install --offline --frozen-lockfile, exit 0 |
| pnpm typecheck | 0 | 0 |
| pnpm test including pnpm build | 0 | 0 |
| Cargo / Vitest / Playwright | 77 / 205 / 40 passed | 77 / 205 / 40 passed |
| scripts/rehearse-phase2.ps1 with release CLI and historical trust | 12 expected, exit 0 | 12 expected, exit 0 |

[Case results](deterministic.tsv) are the shared outcomes from Cargo output, target/vitest-all.json and target/playwright.json. The [quickstart](../../specs/verify-music-licenses/quickstart.md) describes setup. Separate workspace checks passed for formatting, locked offline Clippy with warnings denied, pinned tools, loopback preview and the Linux collector smoke test. GitHub-hosted jobs have not run.

Initial builds differed in Windows linker timestamps and identifiers and in CSS from implicit source discovery. The MSVC release link now uses /Brepro. Tailwind scans explicit source directories. The two final offline manifests matched. This check covers two build roots on one machine. It does not establish cross-machine binary identity or [independent acceptance](distribution.md).

~~~text
92bbb6691c8a5912733876763db1be59b0183cee630a10cc52c65c04e77d7077  verifier.html
e4194afcf826a1aa27cba7e8a3f4483786e372f8469c2914cd78f87dd765575e  studio-offline.html
d843080fe8e7dbec1ddbd67ef58c1e9b14cbe9b53f3aaae170bb1bc6f726fd64  stemproof.exe
~~~

With brief A, the CLI returned 0 for A, 1 for B with campaign conflict and 0 for the stripped master with its matching backup. Missing trust returned 2 and a missing WAV path returned 3. Reversing briefs reversed the campaign verdicts. The deliberately altered sample and substituted receipt failed. The 57-row [mutation record](adversarial.tsv) matched both reruns byte for byte.

In separate scratch copies, changing drums.wav, editing the saved binding, adding a source map or verification bypass and modifying a published copy each caused the expected check to fail. No tracked fixture was modified.
