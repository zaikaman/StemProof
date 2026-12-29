# Full Orbit transaction evidence

All seven transactions are on **Stellar Testnet**, 29 December 2026. Each link opens a transaction in Stellar Expert. The [checkout](deployments.md) serves public and private purchases.

| Testnet action | Ledger | Fee in stroops | Stellar Expert transaction |
| --- | ---: | ---: | --- |
| WASM upload | 6498745 | 47982677 | [f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95](https://stellar.expert/explorer/testnet/tx/f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95) |
| Checkout deployment | 6498751 | 110006 | [e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b](https://stellar.expert/explorer/testnet/tx/e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b) |
| PLONK key registration | 6498772 | 219690 | [f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d](https://stellar.expert/explorer/testnet/tx/f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d) |
| Spring | 6498893 | 72383 | [00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690](https://stellar.expert/explorer/testnet/tx/00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690) |
| Winter | 6498858 | 72535 | [ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f](https://stellar.expert/explorer/testnet/tx/ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f) |
| Winter PLONK | 6498824 | 478109 | [a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9](https://stellar.expert/explorer/testnet/tx/a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9) |
| Spring PLONK | 6498833 | 167547 | [e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805](https://stellar.expert/explorer/testnet/tx/e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805) |

Run `node scripts/verify-testnet.mjs --hosted` from the repository root. The script reads Soroban RPC, Horizon, the backend and the two hosted capability endpoints. It checks the executable and registered key, transaction results, ledgers and fees, checkout modes, public payouts and the PLONK key, context and all nine public signals. It sends no payments. The redacted proofs were regenerated with fresh randomness. Their public statements match the checkout. Verify the exported proof itself offline.

The browser replays [certified examples](../../fixtures/orbit/index.json). A Testnet reset or expired provider history can make an explorer link or online check unavailable. Always report that limitation separately from the offline result. The network fees above are separate from the licensing payments. [Trace Spring](spring-trace.md) or [verify a redacted purchase](../acceptance/zk-compliance.md).
