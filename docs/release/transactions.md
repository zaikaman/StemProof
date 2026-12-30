# Full Orbit transaction evidence

The first seven transactions are on **Stellar Testnet**, 29 December 2026 on [CBZMR5ON…](deployments.md). The 2026 protocol rows add verified Testnet transactions for CAP-71, CAP-84, and CAP-87 (`26` and `30` December 2026). Each link opens the transaction in Stellar Expert.

| Testnet action | Contract | Ledger | Fee in stroops | Stellar Expert transaction |
| --- | --- | ---: | ---: | --- |
| WASM upload | `CBZMR5ON…` | 6498745 | 47982677 | [f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95](https://stellar.expert/explorer/testnet/tx/f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95) |
| Checkout deployment | `CBZMR5ON…` | 6498751 | 110006 | [e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b](https://stellar.expert/explorer/testnet/tx/e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b) |
| PLONK key registration | `CBZMR5ON…` | 6498772 | 219690 | [f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d](https://stellar.expert/explorer/testnet/tx/f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d) |
| Spring | `CBZMR5ON…` | 6498893 | 72383 | [00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690](https://stellar.expert/explorer/testnet/tx/00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690) |
| Winter | `CBZMR5ON…` | 6498858 | 72535 | [ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f](https://stellar.expert/explorer/testnet/tx/ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f) |
| Winter PLONK | `CBZMR5ON…` | 6498824 | 478109 | [a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9](https://stellar.expert/explorer/testnet/tx/a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9) |
| Spring PLONK | `CBZMR5ON…` | 6498833 | 167547 | [e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805](https://stellar.expert/explorer/testnet/tx/e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805) |
| CAP-71 smart-account deploy | `CASYWBF5…` | 6521030 | 156176 | [2f1ff51d033081531e30bb0eced17c2e908aa72606d131694f5da6ecd7da1fc3](https://stellar.expert/explorer/testnet/tx/2f1ff51d033081531e30bb0eced17c2e908aa72606d131694f5da6ecd7da1fc3) |
| CAP-71 passkey `add_delegate` | `CASYWBF5…` | 6521034 | 120407 | [4a889c71e0cf32f3bbce57cb41f6ed79298c2c2fc0b525bfc0494fda26b1a02d](https://stellar.expert/explorer/testnet/tx/4a889c71e0cf32f3bbce57cb41f6ed79298c2c2fc0b525bfc0494fda26b1a02d) |
| CAP-71 delegated checkout | `CBZMR5ON…` | 6521035 | 98491 | [62f4a66d70add02dd92965a5b71e8da87f43e42d31a4d60fe4bc132e28ffef7d](https://stellar.expert/explorer/testnet/tx/62f4a66d70add02dd92965a5b71e8da87f43e42d31a4d60fe4bc132e28ffef7d) |
| CAP-84 muxed USDC split | `CD4T5LJ…` | 6447218 | 146192 | [9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028](https://stellar.expert/explorer/testnet/tx/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028) |
| CAP-87 `register_pq_key` | `CBZMR5ON…` | 6521045 | 302780 | [80aa8124e3420225f5ce843ce2a253e5ff7b0a7e1fceebd91338aa02f8d28708](https://stellar.expert/explorer/testnet/tx/80aa8124e3420225f5ce843ce2a253e5ff7b0a7e1fceebd91338aa02f8d28708) |
| CAP-87 hybrid checkout | `CBZMR5ON…` | 6521046 | 99949 | [e7831cf6968a4b5f7e8d1ad86b05d2a829564b8c5688d22793a4ed3d3e4b1cff](https://stellar.expert/explorer/testnet/tx/e7831cf6968a4b5f7e8d1ad86b05d2a829564b8c5688d22793a4ed3d3e4b1cff) |

## Measured privacy tradeoff (public vs PLONK on `CBZMR5ON…`)

Metrics come from Soroban RPC `getTransaction` diagnostics (`core_metrics`), `target/private-terms/compliance.r1cs` / `plonk.zkey`, and 10-run local medians of `./dist/stemproof.exe` (`verify` for WAVs; `verify-compliance` for `.stpf` receipts).

| Mode | Testnet fee (stroops) | Fee vs Spring public | Soroban CPU insn | Tx size (bytes) | Circuit size | Offline CLI verify (median) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Spring public (3 payouts) | 72,383 | 1.00× | 5,831,989 | 6,196 | None | 95.7 ms |
| Winter public (3 payouts) | 72,535 | 1.00× | 5,831,989 | 6,196 | None | 97.4 ms |
| Spring PLONK (1 private) | 167,547 | 2.31× (+95,164) | 143,367,752 (24.6×) | 32,440 (5.24×) | 10,531 PLONK gates (5,324 R1CS, domain 2^14) | 36.6 ms |
| Winter PLONK (1 private) | 478,109 | 6.61× (+405,726) | 143,057,431 (24.5×) | 32,440 (5.24×) | 10,531 PLONK gates (5,324 R1CS, domain 2^14) | 36.7 ms |

Run `node scripts/verify-testnet.mjs --hosted` from the repository root. The script reads Soroban RPC, Horizon, the backend and the two hosted capability endpoints. It checks the executable and registered key, all 13 transaction results, ledgers and fees, checkout modes, public and CAP-84 muxed payouts, CAP-71 delegated smart-account payer, CAP-87 inline ML-DSA-44 key payload, and the PLONK key, context and all nine public signals. It sends no payments. The redacted proofs were regenerated with fresh randomness. Their public statements match the checkout. Verify the exported proof itself offline.

The browser replays [certified examples](../../fixtures/orbit/index.json). A Testnet reset or expired provider history can make an explorer link or online check unavailable. Always report that limitation separately from the offline result. The network fees above are separate from the licensing payments. [Trace Spring](spring-trace.md), [verify a redacted purchase](../acceptance/zk-compliance.md), or inspect [CAP-71](../acceptance/cap71-smart-account.md), [CAP-84](../acceptance/usdc-cap84.md) and [CAP-87](../acceptance/cap87-pq.md).
