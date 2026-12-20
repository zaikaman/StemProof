# Controlled purchases

On 18 December 2026 the same producer reused three standing grants on [Stellar Testnet](deployments.md). Drums received 2 test XLM, bass 3 and keys 4 in each checkout. All accounts are controlled demo accounts. The artist labels identify synthetic fixtures. Replay the saved purchases offline without resubmitting them.

| Campaign | Ledger | Transaction hash | Fee in stroops |
|---|---:|---|---:|
| [Northstar Spring](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | 6301558 | dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761 | 171,779 |
| [Northstar Winter](https://stellar.expert/explorer/testnet/tx/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | 6301576 | 699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee | 171,931 |

## Marketplace checkout with self-owned drums

The [v2.1 deployment](deployments.md) at `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` settled [25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627](https://stellar.expert/explorer/testnet/tx/25cee317727aa149bd70594d0098123f6ae4e2fa1a2ca34c22e692849c718627) at Testnet ledger 6311881. The payer owned drums. Bass received 3 XLM and keys received 4 XLM. The fee was 177,676 stroops.

See the [rehearsal](../acceptance/marketplace.md) and [walkthrough](../../README.md#work-with-a-new-campaign). Marketplace and Dashboard report catalog data. Studio’s RPC report is provisional until archive verification. Client approval records a decision about a version. Check the signed file against the client’s independently supplied brief.

## December 19 multitrack checkout on Stellar Testnet

The [deployment](https://stellar.expert/explorer/testnet/tx/ed1e3946fd57141f2a647b64420edccfb2f2ceef90f6889e013cab362b1036b7) created contract `CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF` at ledger 6334216. The build compares its optimized WASM hash with the deployment pin and checks the shared checkout interface.

- [Archived purchase at ledger 6334243](https://stellar.expert/explorer/testnet/tx/6963f42b9b575c0134a7303c31b349ddc5222765d41efd47899e85cd173ee50b) paid 2 Testnet XLM per recording for three mono sources and one stereo source. Five clips use four licenses. Run `pnpm demo:arrangement` after building to verify the captured evidence locally.
- [Browser rehearsal at ledger 6334354](https://stellar.expert/explorer/testnet/tx/7bf3caf360cce8b491e18e1e591d4463bbb1f0227205e2d418f13cff607eeb21) was a separate purchase using the staging service. The saved order recovered the archived receipt and exported a verified WAV.

Both used project-controlled demo accounts and synthetic recordings. Neither represents third-party adoption. A 16-license RPC simulation used 25,759,959 instructions and 23,876 transaction bytes. This was a simulation, not a 16-license payment.
