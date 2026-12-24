# Full Orbit T063 · Controlled testnet checkout

> Historical record of the 15 December 2026 controlled checkout. It documents a retired checkout profile and one completed pilot, not current release status or a current runbook. Use the [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for current steps.

On 15 December 2026 (`2026-12-15 02:41:08 UTC`), the operator approved one live controlled testnet checkout ([T193](us2.md#t193-evidence)) on `CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ`. No separate second Phase 7 live payment has been broadcast yet; the Phase 7 replay suite exercises the two post-cutoff controlled purchases (`6249523` and `6249541`) alongside the T193 pilot below. All times below are UTC.

## Public evidence

| Field | Observed value |
|---|---|
| Network | Stellar testnet, Protocol 30, profile `testnet-p30-20261215` |
| [Transaction](https://stellar.expert/explorer/testnet/tx/deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76) | `deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76` |
| [Checkout](https://lab.stellar.org/r/testnet/contract/CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ) | `CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ` |
| Deployment WASM SHA-256 | `e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1` |
| Marker | Ledger 6255763, order digest `19c60a51716ebee6e1f97ef87c68775ed3a12ae2d4cc7ea898a0f76cb475da9d` |
| Payer | `GAOWFOQTRWRQJ73ZVEWSV6T3IXB4ELACW4WELOWCVR6JP33CWRWQZNIJ` |
| Drums | 2 test XLM to `GCQEGU4RDGSVSDPYZBWL7ONHRUXGEOH63DGG4UYJGAHCSBFT6LZSUVIO` |
| Bass | 2 test XLM to `GA7RMBOCFONVYB4E67A662GLJXVB2H6B5F4H6MDD2SRTIDGPXJ5LGL25` |
| Keys | 2 test XLM to `GAGJI34XFLI4NV4ROQZTE74CLUJSBYWDNMEW7W4XRNGLYIZJEMZFFFCS` |

The payer was funded by the Stellar testnet faucet. The operator-controlled roles used fresh keys for three musicians, three payout accounts and a separate editor. Each order used the cleared example sources, three new quotes and three final consents. Studio validated the orders under a new controlled roster. This exercise used a disposable software wallet. Independent human identification, Varial prompts and hosted provider flows remain untested.

## Balances and costs

The account snapshots at ledgers 6255753 and 6255763 agree with the operation metadata. Amounts below are in stroops.

| Role | Account | Before | After |
|---|---|---:|---:|
| Payer | `GAOWFOQTRWRQJ73ZVEWSV6T3IXB4ELACW4WELOWCVR6JP33CWRWQZNIJ` | 100,000,000,000 | 99,939,893,314 |
| Drums | `GCQEGU4RDGSVSDPYZBWL7ONHRUXGEOH63DGG4UYJGAHCSBFT6LZSUVIO` | Absent | 20,000,000 |
| Bass | `GA7RMBOCFONVYB4E67A662GLJXVB2H6B5F4H6MDD2SRTIDGPXJ5LGL25` | Absent | 20,000,000 |
| Keys | `GAGJI34XFLI4NV4ROQZTE74CLUJSBYWDNMEW7W4XRNGLYIZJEMZFFFCS` | Absent | 20,000,000 |

The signed proposal specified 124,598 stroops. The network charged 106,686 stroops (`0.0106686` test XLM). No mainnet spending.

## Interruption and recovery

1. The [operator preflight](us2.md#t192-operator-procedure) passed with `pnpm test:testnet`. The controlled rollback test passed. The unsigned one-stroop third payout was rejected in simulation without a charge. The separate valid order passed simulation with all three addresses absent.
2. One authorized software signature was submitted to Stellar Testnet (`deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76`), closing in ledger 6255763 at `02:41:08 UTC` (`1797302468`) while the studio was closed.
3. After checkpoint 6255807 published, `exnode` collected the 158,151-byte certified proof bundle at `02:46:07 UTC` (SHA-256 `1d9af7b16c73d14c44126b81b8adaf4aabeec395e9cbc1ecd550447b2979622b`).
4. The observation run of `pnpm test:testnet` exited 0 with the original hash, matching marker, three account creations, exact balance deltas, actual fee and authenticated settlement. With the network disconnected from verification, the WASM settlement verifier accepted the downloaded receipt for this order and rejected it for the negative order.

## Result and remaining work

**T193 passed for the post-cutoff controlled testnet pilot.** The [host rollback check](us2.md#separate-failure-evidence) establishes failed final-transfer atomicity separately. Judges can compare the linked testnet record with the three accounts above and repeat the [offline checks](us2.md#full-orbit-phase-7-replay-on-15-december-2026). A separate second live repetition for T063 remains open pending operator approval. Keep the pilot journal, keys, orders and policy private. Never resubmit this purchase.

For future approved pilots, Examples offers contributor and reviewer setup. Opening the pilot clears the active draft selection and trust inputs and rejects published example signing keys. The operator must still check custody independently. The [operator procedure](us2.md#t192-operator-procedure) separates preflight, one wallet authorization and observation.

Hosted acceptance, protected delivery, and a second live pilot repetition remain separate checks.
