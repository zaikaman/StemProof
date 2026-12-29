# Marketplace rehearsal on Stellar Testnet

The [Spring and Winter trace](../release/transactions.md) documents controlled Testnet activity. Use [the demo](../demo/rehearsal.md) to check the delivery without sending another payment.

## Reproduce the checks

After [setup](../../apps/workspace-service/README.md#marketplace-rehearsal), run `node apps/workspace-service/test/marketplace.live.mjs`. Each new run uses a separate PostgreSQL 17 container on loopback and a temporary directory for recordings. A new run name creates a new Testnet purchase. Keep the browser profile and journal private.

Chromium connected a Friendbot-funded Testnet wallet. The runner used that wallet to sign a fresh drum listing through the API. In Marketplace it filtered bass by gain permission and played Warm Sub. In Studio it selected the published drums, changed Locked Gain’s volume, exercised the suggested swap and checked the resulting three recording IDs. The runner used the wallet adapter to sign the checkout, with a zero price for drums and no self-transfer.

A browser reload interrupted signing after settlement. The runner resumed with the same profile and recorded hash, without another payment. All three anonymous original requests returned 403. After RPC order registration the buyer signed a separate challenge for each original. Each downloaded PCM digest matched its signed grant and differed from the marked preview.

## Signed delivery and client review

Compare the verified delivery with the exact downloaded WAV. Test the same payment with the wrong client brief. A change to the independent campaign must leave the payment verdict intact. Keep the private WAV, review link, wallet and journal outside the repository.

## Judge checks

| Criterion | What to inspect | Limitation |
|---|---|---|
| Working product | Compare the [Spring payouts](../release/spring-trace.md) and run the disconnected demo with `pnpm demo -Check -Port 5307`. | Live export waits for the archive checkpoint. |
| Innovation | Switch the independent brief offline and check that payment evidence stays valid. | A successful payment alone cannot establish scope. |
| Market fit | Use two saved mixes to leave timestamped feedback and approve a specific version in a separate browser. | This is an automated rehearsal. It supplies no human timing or willingness-to-use evidence. |
| Code quality | Run `pnpm test`. The workspace checks exercise focus return, mobile navigation and overflow at 390 and 1280 pixels. | Chromium coverage leaves other browsers and assistive technology for manual review. |
