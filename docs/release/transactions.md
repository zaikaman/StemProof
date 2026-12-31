# Full Orbit transaction evidence

The first seven transactions are on **Stellar Testnet**, 31 December 2026 on [CC4NM2E7…](deployments.md) (`source_repo`-tagged SEP-55 Verified Build). The 2026 protocol rows add verified Testnet transactions for CAP-71 (`31` December 2026), CAP-84 (`26` December 2026 historical `v4-assets`), and CAP-87 (`31` December 2026). Each link opens the transaction in Stellar Expert.

| Testnet action | Contract | Ledger | Fee in stroops | Stellar Expert transaction |
| --- | --- | ---: | ---: | --- |
| WASM upload | `CC4NM2E7…` | 6536625 | 58316775 | [3cc3cde49b9319c759ddf0bb83aea0390c1ef387f820e1dc1b690bc67dc37c19](https://stellar.expert/explorer/testnet/tx/3cc3cde49b9319c759ddf0bb83aea0390c1ef387f820e1dc1b690bc67dc37c19) |
| Checkout deployment | `CC4NM2E7…` | 6536626 | 132344 | [51a786126bf8fb4af2ba24b9915e36f6eb26bf0a26dec611fd0d2a3aef01d1ba](https://stellar.expert/explorer/testnet/tx/51a786126bf8fb4af2ba24b9915e36f6eb26bf0a26dec611fd0d2a3aef01d1ba) |
| PLONK key registration | `CC4NM2E7…` | 6536627 | 264031 | [55b64c8fad9105874496ee594ece63855b7855760fd794a4af2894554f2daaf6](https://stellar.expert/explorer/testnet/tx/55b64c8fad9105874496ee594ece63855b7855760fd794a4af2894554f2daaf6) |
| Spring | `CC4NM2E7…` | 6536660 | 82260 | [9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62](https://stellar.expert/explorer/testnet/tx/9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62) |
| Winter | `CC4NM2E7…` | 6536661 | 82260 | [4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d](https://stellar.expert/explorer/testnet/tx/4e8448461d7a31cecdfada9d15bf25b19bff16cf51fb7d317826379c2f64162d) |
| Winter PLONK | `CC4NM2E7…` | 6536683 | 263556 | [8a7b11ff19dfaf7f147905607b3de62ceeefc72c7bea0674cfadd42a599b1ca3](https://stellar.expert/explorer/testnet/tx/8a7b11ff19dfaf7f147905607b3de62ceeefc72c7bea0674cfadd42a599b1ca3) |
| Spring PLONK | `CC4NM2E7…` | 6536690 | 177271 | [5cdb5f780254dcde113164c3666d15e2b85796959edb9ef814a25d2fc0a8cd12](https://stellar.expert/explorer/testnet/tx/5cdb5f780254dcde113164c3666d15e2b85796959edb9ef814a25d2fc0a8cd12) |
| CAP-71 smart-account deploy | `CBFMH2VE…` | 6536667 | 170793 | [33d2f133546803b49fe44ce3f12ebf225ccf0ef7023de7c0ccac7d887cd993ed](https://stellar.expert/explorer/testnet/tx/33d2f133546803b49fe44ce3f12ebf225ccf0ef7023de7c0ccac7d887cd993ed) |
| CAP-71 passkey `add_delegate` | `CBFMH2VE…` | 6536669 | 130811 | [a8e986cce6c65539f512bf6d4e90669c3a5d01b045bf198e23061fde9611fcb6](https://stellar.expert/explorer/testnet/tx/a8e986cce6c65539f512bf6d4e90669c3a5d01b045bf198e23061fde9611fcb6) |
| CAP-71 delegated checkout | `CC4NM2E7…` | 6536671 | 105695 | [a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92](https://stellar.expert/explorer/testnet/tx/a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92) |
| CAP-84 muxed USDC split | `CD4T5LJ…` | 6447218 | 146192 | [9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028](https://stellar.expert/explorer/testnet/tx/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028) |
| CAP-87 `register_pq_key` | `CC4NM2E7…` | 6536699 | 325385 | [a79c305af853552c864b41fec0c4543ea73819502caa12f1fa32cad1f0584232](https://stellar.expert/explorer/testnet/tx/a79c305af853552c864b41fec0c4543ea73819502caa12f1fa32cad1f0584232) |
| CAP-87 hybrid checkout | `CC4NM2E7…` | 6536700 | 104676 | [3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08](https://stellar.expert/explorer/testnet/tx/3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08) |

## Measured privacy tradeoff (public vs PLONK on `CC4NM2E7…`)

Metrics come from Soroban RPC `getTransaction` diagnostics (`core_metrics`), `target/private-terms/compliance.r1cs` / `plonk.zkey`, and 10-run local medians of `./dist/stemproof.exe` (`verify` for WAVs; `verify-compliance` for `.stpf` receipts).

| Mode | Testnet fee (stroops) | Fee vs Spring public | Soroban CPU insn | Tx size (bytes) | Circuit size | Offline CLI verify (median) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Spring public (3 payouts) | 82,260 | 1.00× | 5,832,009 | 6,196 | None | 101.7 ms |
| Winter public (3 payouts) | 82,260 | 1.00× | 5,832,009 | 6,196 | None | 100.3 ms |
| Spring PLONK (1 private) | 177,271 | 2.15× (+95,011) | 143,337,664 (24.6×) | 32,440 (5.24×) | 10,531 PLONK gates (5,324 R1CS, domain 2^14) | 37.9 ms |
| Winter PLONK (1 private) | 263,556 | 3.20× (+181,296) | 143,381,924 (24.6×) | 32,440 (5.24×) | 10,531 PLONK gates (5,324 R1CS, domain 2^14) | 39.3 ms |

Run `node scripts/verify-testnet.mjs --hosted` from the repository root. The script reads Soroban RPC, Horizon, the backend and the two hosted capability endpoints. It checks the executable and registered key, all 13 transaction results, ledgers and fees, checkout modes, public and CAP-84 muxed payouts, CAP-71 delegated smart-account payer, CAP-87 inline ML-DSA-44 key payload, and the PLONK key, context and all nine public signals. It sends no payments. The redacted proofs were regenerated with fresh randomness. Their public statements match the checkout. Verify the exported proof itself offline.

The browser replays [certified examples](../../fixtures/orbit/index.json). A Testnet reset or expired provider history can make an explorer link or online check unavailable. Always report that limitation separately from the offline result. The network fees above are separate from the licensing payments. [Trace Spring](spring-trace.md), [verify a redacted purchase](../acceptance/zk-compliance.md), or inspect [CAP-71](../acceptance/cap71-smart-account.md), [CAP-84](../acceptance/usdc-cap84.md) and [CAP-87](../acceptance/cap87-pq.md).
