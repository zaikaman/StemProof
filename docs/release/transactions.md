# Controlled purchases

## Phase 12 · 27 December 2026

These Stellar Testnet payments used isolated services and project-controlled wallets. The [release audit](checklist.md) records recovery, access checks and offline results. The new WAVs stayed private. The downloadable comparison still uses the December 18 pair.

| Rehearsal | Ledger | Payouts in test XLM | Fee in stroops |
| --- | ---: | --- | ---: |
| [Unified v4 recovery](https://horizon-testnet.stellar.org/transactions/2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6/operations) | 6470076 | 1, 2, 3 | 54,699 |
| [Three-slot checkout](https://horizon-testnet.stellar.org/transactions/ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3/operations) | 6471170 | 2, 3, 4 | 7,740,378 |

Both Phase 12 transactions paid the 100-stroop base inclusion fee (no surge pricing). From Soroban RPC `TransactionMeta`, the three-slot checkout paid 33,885 non-refundable + 7,706,393 refundable stroops (7,704,527 rent) because the older `CC67EHHX...` instance and 13,287-byte WASM were archived and restored inline (`archived_soroban_entries: [5, 6]`, TTL ledger 6592129, 9,712 disk read bytes, 9,972 write bytes; bid 8,901,461 resource fee). The live v4 recovery paid 25,774 non-refundable + 28,825 refundable stroops (26,549 rent, no archived entries, TTL ledger 6591035, 576 disk read bytes, 836 write bytes; bid 64,358 resource fee). When `CC67EHHX...` was live at ledger 6301558, the Spring run paid 171,779 stroops total with a 100-stroop inclusion fee and no restoration.

## Packaged comparison · 18 December 2026

On 18 December 2026 the same producer reused three standing grants on [Stellar Testnet](deployments.md). Drums received 2 test XLM, bass 3 and keys 4 in each checkout. All accounts are controlled demo accounts. The artist labels identify synthetic fixtures. Replay the saved purchases offline without resubmitting them.

| Campaign | Ledger | Transaction hash | Fee in stroops |
|---|---:|---|---:|
| [Northstar Spring](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | 6301558 | dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761 | 171,779 |
| [Northstar Winter](https://stellar.expert/explorer/testnet/tx/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | 6301576 | 699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee | 171,931 |

## Marketplace checkout with self-owned drums

The [v2.1 deployment](deployments.md) at `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` settled [25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) at Testnet ledger 6311881. The payer owned drums. Bass received 3 XLM and keys received 4 XLM. The fee was 177,676 stroops.

See the [rehearsal](../acceptance/marketplace.md) and [walkthrough](../../README.md#work-with-a-new-campaign). Marketplace and Dashboard report catalog data. Studio’s RPC report is provisional until archive verification. Client approval records a decision about a version. Check the signed file against the client’s independently supplied brief.

## December 21 negotiated checkout on Stellar Testnet

The [private checkout](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) settled at ledger 6360708 on the [December 21 deployment](deployments.md). The producer requested recuts for 6 XLM on a new musician listing of Golden Chords priced publicly at 3.5 XLM. The musician signed a 7 XLM counteroffer. The producer accepted it and paid 11 XLM plus a 230,197 stroop network fee. RPC transaction metadata confirmed all three balance increases.

| Recording | Testnet payee | XLM |
| --- | --- | ---: |
| Drums | `GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4` | 2 |
| Bass | `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 2 |
| Golden Chords | `GAP2E23VFQF2XJJGVH37VVIWBAGPDHO5K2YQXXZ2SJT5SS7TWDG5ZCYU` | 7 |

This [controlled rehearsal](../acceptance/private-permissions.md) used two browser profiles and a disposable workspace service. The ledger proves settlement. The negotiation and agreement text remain off chain.

## December 19 multitrack checkout on Stellar Testnet

The [deployment](https://stellar.expert/explorer/testnet/tx/ed1e3946fd57141f2a647b64420edccfb2f2ceef90f6889e013cab362b1036b7) created contract `CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF` at ledger 6334216. The build compares its optimized WASM hash with the deployment pin and checks the shared checkout interface.

- [Archived purchase at ledger 6334243](https://stellar.expert/explorer/testnet/tx/6963f42b9b575c0134a7303c31b349ddc5222765d41efd47899e85cd173ee50b) paid 2 Testnet XLM per recording for three mono sources and one stereo source. Five clips use four licenses. Run `pnpm demo:arrangement` after building to verify the captured evidence locally.
- [Browser rehearsal at ledger 6334354](https://stellar.expert/explorer/testnet/tx/7bf3caf360cce8b491e18e1e591d4463bbb1f0227205e2d418f13cff607eeb21) was a separate purchase using the staging service. The saved order recovered the archived receipt and exported a verified WAV.

Both used project-controlled demo accounts and synthetic recordings. Neither represents third-party adoption. A 16-license RPC simulation used 25,759,959 instructions and 23,876 transaction bytes. This was a simulation, not a 16-license payment.
