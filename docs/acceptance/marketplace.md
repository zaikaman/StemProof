# Marketplace rehearsal on Stellar Testnet

On 18 December 2026 a browser session purchased two licenses alongside its own drums. This was a live Testnet checkout of controlled recordings using [checkout v2.1](../release/deployments.md). The [two campaign examples](../release/transactions.md) remain separate historical purchases.

[Transaction 25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) settled at ledger **6311881**. The RPC operation metadata gave these native balances in stroops. The transaction fee of **177,676 stroops** is accounted for separately from the operation.

| Account | Before | After | Change in test XLM |
|---|---:|---:|---:|
| Payer and drums `GB5BMTW6DRKRIZ2A36WBFQR4A2V43S2NFV6VTH7QFL2CKYZUTFEUUX3F` | 99,999,793,628 | 99,929,793,628 | −7 |
| Bass `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 100,210,000,000 | 100,240,000,000 | +3 |
| Keys `GD2S77FK4PCSCHRAYFZ5GA7DMF3LZ37CEM34TYKHKVYMJNECUQYRDQCY` | 100,280,000,000 | 100,320,000,000 | +4 |

## Reproduce the checks

After [setup](../../apps/workspace-service/README.md#marketplace-rehearsal), run `node apps/workspace-service/test/marketplace.live.mjs`. Each new run uses a separate PostgreSQL 17 container on loopback and a temporary directory for recordings. A new run name creates a new Testnet purchase. Keep the browser profile and journal private.

Chromium connected a Friendbot-funded Testnet wallet. The runner used that wallet to sign a fresh drum listing through the API. In Marketplace it filtered bass by gain permission and played Warm Sub. In Studio it selected the published drums, changed Locked Gain’s volume, exercised the suggested swap and checked the resulting three recording IDs. The runner used the wallet adapter to sign the checkout, with a zero price for drums and no self-transfer.

A browser reload interrupted signing after settlement. The runner resumed with the same profile and recorded hash, without another payment. All three anonymous original requests returned 403. After RPC order registration the buyer signed a separate challenge for each original. Each downloaded PCM digest matched its signed grant and differed from the marked preview.

## Signed delivery and client review

The collector assembled the proof after checkpoint 6311935. The runner verified settlement, rendered the lossless mix and signed the private edition. It created a private review through the API, posted a timestamped comment and approved the delivery version. The first successful review download matched the signed WAV byte for byte (7,639,234 bytes, SHA-256 `2d986e64295ddefcb80a1b70a9beec562d3f9a51179e364587497e8a84dcff3b`).

The native CLI and disconnected Chromium verifier both returned **Pass**. The WebAssembly verifier returned **Fail** after changing only the campaign ID in the brief. Settlement still passed in both checks. The automatic check uses a generated brief and service-supplied trust files. A real reviewer must confirm both independently. The private WAV, link, wallet and journal stay outside the repository.

## Judge checks

| Criterion | What to inspect | Limitation |
|---|---|---|
| Working product | Compare the operation balances above and run the disconnected demo with `pnpm demo -Check -Port 5307`. | Live export waits for the archive checkpoint. |
| Innovation | Compare this self-owned checkout with the three-payment fixtures. Switch the independent brief offline and check that payment evidence stays valid. | A successful payment alone cannot establish scope. |
| Market fit | Use two saved mixes to leave timestamped feedback and approve a specific version in a separate browser. | This is an automated rehearsal. It supplies no human timing or willingness-to-use evidence. |
| Code quality | Run `pnpm test`. The workspace checks exercise focus return, mobile navigation and overflow at 390 and 1280 pixels. | Chromium coverage leaves other browsers and assistive technology for manual review. |
