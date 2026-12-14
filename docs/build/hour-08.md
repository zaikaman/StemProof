# Upstream gate · 2026-12-15

Base 5498061 plus working tree on main. T016–017 checked git revision and Get-FileHash against the [snapshot inventory](../../fixtures/receipts/upstream/README.md). See the [trust review](../../fixtures/trust/profiles.md). Live enrollment remains separate. T018 node scripts/fixtures/audio.mjs produced three full-length parts and a preview with headroom. Playback sign-off remains open.

T019–022 cargo test --offline -p stemproof-verification --test upstream -- --nocapture initially failed on missing modules. After integration all three tests passed. Debug Windows x64, 483.53 ms for ledger 65802222 with 30 signers and one successful invocation. As required the stricter check reported missing transactions. Adding a default XDR event to the empty list invalidated authentication in 505.22 ms. Wrong network, v1, missing successor and oversize controls rejected. This permits local contract development only. No payment inferred.
