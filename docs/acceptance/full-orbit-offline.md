# Full Orbit offline acceptance

[Run the walkthrough](../demo/rehearsal.md) from the packaged checkout. The browser test command is `pnpm demo -BrowserCheck -NoOpen` after installing dependencies and Chromium. A separate `node demo.mjs -Check` requires only Node.js 24.

The release rehearsal checked 146 local files and 83 previews, reviewed both WAVs under both campaigns, changed one sample, restored the original, downloaded a PDF and verified the Spring PLONK receipt with matching and mismatching commitments. The downloaded verifier ran with networking disabled. These checks used one operator’s machine.

Use [the current manifest](../../fixtures/orbit/index.json) and [capsule checksums](../../demo/SHA256SUMS). A checksum from the same channel detects drift but cannot authenticate the publisher. Independent distribution and verification on another operator’s machine remain separate work. See [the distribution protocol](distribution.md).
