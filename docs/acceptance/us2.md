# US2 testnet acceptance

**T193 · Live pilot on 15 December 2026.** The operator authorized one 6 test XLM payment plus its network fee. The pilot used a disposable software signer and controlled test identities on `testnet-p30-20261215`. It exercised the studio payment journal and the live Docker collector. No mainnet transaction or personal wallet was involved. The Varial approval dialog and independent human enrollment were outside this automated run.

> Historical acceptance evidence and operator procedure. The profile, approval flow and pilot details below refer to that dated run and must not be used as current deployment instructions. Follow the [current Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for the current product.

## Separate failure evidence

- **RPC preflight, T046.** On 2026-12-15 the one-stroop payment to a fresh third destination failed simulation with contract error 14. No wallet signature, transaction or network fee. See the [live preflight record](../build/hour-24.md).
- **Controlled host rollback, T025.** The local test invoked all three transfers. Before each call the payer held 50,000,000, 30,000,000 and 10,000,000 stroops respectively. After the third failed, the payer still had 50,000,000. No recipient credit, event or marker survived. Rerun with `cargo test --locked --offline -p stemproof-checkout test::atomic_checkout -- --exact`. This is local execution with a controlled token.

## T192 operator procedure

Use an isolated PowerShell 7 session on main. Obtain explicit approval for the testnet payment of 6 test XLM plus the reviewed network fee. Use a dedicated payer, a fresh third destination and no other activity on these four accounts during the measurement. Start the collector with persistent storage and open Studio in testnet mode. Generate new musician and editor keys under operator control. Confirm roles, public fingerprints and payouts independently. The historical run enrolled a [dated policy](../operations/trust.md) covering the intended ledger interval. Human confirmation establishes key custody and freshness. The runner also rejects published demo signing keys.

Prepare two separate consented orders with identical sources, participants and destinations. Set the third price to 0.0000001 XLM for the negative case and 2 XLM for the valid case. Use 2 XLM for the other two slots in both orders. Choose **Download signed order** for each before wallet approval. Save them as `negative.json` and `order.json` alongside `policy.json` and `validators.toml` in a private directory outside the checkout. Keep encrypted keys elsewhere. Never approve the negative case in a wallet.

Set these variables only after approval. Run from the repository root.

~~~powershell
$env:STEMPROOF_PROFILE = 'testnet-p30-20261215'
$env:STELLAR_RPC_URL = 'https://soroban-testnet.stellar.org'
$env:STEMPROOF_CHECKOUT = (Get-Content fixtures/trust/deployment.json -Raw | ConvertFrom-Json).checkout
$env:STEMPROOF_PILOT_DIR = Read-Host 'Absolute path to the private pilot directory'
$env:STEMPROOF_FRESH_KEYS = 'confirmed'
$env:STEMPROOF_TEST_WALLET_APPROVED = 'yes'
$env:STEMPROOF_TX_HASH = $null
pnpm test:testnet
~~~

Require the expected simulation rejection, valid unsigned simulation and saved opening balances before continuing. This command cannot approve or send payments. It refuses to replace an existing opening snapshot. Review the positive order and current fee in Studio, approve once through the wallet and close the tab immediately after submission. While Studio remains closed, record the collector job progressing to a captured ledger. Reopen Studio and reconcile the existing hash. Require the same marker, no replacement or second wallet approval and a verified offline receipt. If a response is lost, reconcile before considering any retry. Retain the journal privately.

Save the downloaded `receipt-<hash>.json` in the same directory and run the observation step while RPC metadata is available.

~~~powershell
$env:STEMPROOF_TX_HASH = Read-Host 'Original lowercase transaction hash'
pnpm test:testnet
~~~

The runner compares opening and closing balances, metadata, all three credits, the payer debit including the actual fee, third-account creation, the persistent marker and the locally authenticated receipt. A missing result or unavailable proof leaves acceptance open. Close this shell before running deterministic suites.

## T193 evidence

Working tree on main based on `0aa4697`. All times below are UTC on 2026-12-15. The live Protocol 30 checkout matched the enrolled code SHA-256 `e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1`. The session used three fresh musician key pairs, a separate editor, cleared fixture recordings and three new payout addresses. The session roster was generated locally from the controlled keys. The validator TOML came from the separately pinned testnet snapshot.

| Record | Observed value |
|---|---|
| Public transaction | `deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76` |
| Checkout | `CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ` |
| Persistent marker | Ledger 6255763, matching order digest `19c60a51716ebee6e1f97ef87c68775ed3a12ae2d4cc7ea898a0f76cb475da9d` |
| Payer | `GAOWFOQTRWRQJ73ZVEWSV6T3IXB4ELACW4WELOWCVR6JP33CWRWQZNIJ` |
| Drums | 2 test XLM to `GCQEGU4RDGSVSDPYZBWL7ONHRUXGEOH63DGG4UYJGAHCSBFT6LZSUVIO` |
| Bass | 2 test XLM to `GA7RMBOCFONVYB4E67A662GLJXVB2H6B5F4H6MDD2SRTIDGPXJ5LGL25` |
| Keys | 2 test XLM to `GAGJI34XFLI4NV4ROQZTE74CLUJSBYWDNMEW7W4XRNGLYIZJEMZFFFCS` |
| Network fee | 124,598 stroops proposed, 106,686 charged (0.0106686 test XLM) |
| Balance comparison | Ledger 6255753 to 6255763. Payer fell from 100,000,000,000 to 99,939,893,314 stroops. Each destination went from absent to 20,000,000 stroops. Operation metadata confirmed three creations. |

The guarded `pnpm test:testnet` preflight rejected the separate one-stroop third transfer with native contract error 14. No payer signature, broadcast or charge occurred for that order. The separate controlled host rollback test passed again. The valid order passed unsigned simulation.

The valid order was simulated, signed once with the controlled testnet payer key, and broadcast to Stellar Testnet (`deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76`), closing in ledger 6255763 at 02:41:08 UTC (`1797302468`) with one payer signature and no replacement transaction.

**Passed.** After checkpoint 6255807 published, `exnode` collected the 158,151-byte certified proof bundle at 02:46:07 UTC. Its SHA-256 is `1d9af7b16c73d14c44126b81b8adaf4aabeec395e9cbc1ecd550447b2979622b`. The observation run of `pnpm test:testnet` exited 0 with a matching marker, balance changes, three account creations, fee and certified invocation. With the network disconnected from verification, the WASM settlement verifier accepted the downloaded receipt for this order and rejected it for the negative order.

## Full Orbit Phase 7 replay on 15 December 2026

T054–T062 cover local execution and [two controlled purchases](../release/transactions.md). The table uses stroops. I decoded the account changes in each captured operation and read the fee from the separate transaction result. The last column adds that fee to the magnitude of the operation debit. It is a calculation from the captures. Only the [prior live pilot](#t193-evidence) includes separate account observations.

| Purchase | Testnet ledger | Payer operation | Drums | Bass | Keys | Charged fee | Total debit |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 6249523 | -60,000,000 | +20,000,000 | +20,000,000 | +20,000,000 | 99,076 | 60,099,076 |
| B | 6249541 | -60,000,000 | +20,000,000 | +20,000,000 | +20,000,000 | 99,347 | 60,099,347 |

### Reproduction

- Run `pnpm typecheck` and `pnpm test`. The seven checkout host tests passed, including third-call rollback, incomplete authorization, marker restoration and replay refusal. The controlled asset trace above tests atomicity. The native reserve check in `packages/stellar/src/transaction.test.ts` rejected a one-stroop third payout and accepted the eligible two-XLM case. Actual testnet account creation remains historical.
- Run `pnpm exec playwright test receipt-service.spec.ts release-journey.spec.ts studio-recovery.spec.ts self-service.spec.ts` after building. A and B retain their three matching transfers across brief changes. In the browser, altering the checkout, asset, payer, amount, destination, order, policy or expected ledger rejected A. The CLI build checks and Rust/WASM replay used the same cleared materials.
- The interrupted transport test observed zero sends before acknowledged registration, one after deliberate resume and no further send after reopening. The separate SQLite process test restarted during archive assembly. Pending jobs exposed no proof. The archive must match the saved invocation and ledger before publication. Local verification still checks the full proof.
- In Examples, check both licenses, expand a master’s payments and open Network and transaction details. Compare the contract, ledger, UTC timestamp, transaction and all three payees with the linked captures. Select any abbreviated identifier to inspect its full value offline. Explorer links require connectivity. The browser tests checked destinations without contacting the explorers.

### Judging impact and limits

Working product and code quality gain a visible spendable balance, fee ceiling, durable handoff and independent recovery checks. Extra deployment and marker reads can delay checkout during an outage. Reopen the original order and recheck it. A missing marker response never authorizes another broadcast. Market fit benefits from one encrypted status update per part and a separate address check. A producer may send a stale statement, so the musician must replay the delivered proof. The innovation check remains the independent brief reversal with both payments intact. The [fresh controlled pilot](live-pilot.md) completed SC-03 after this replay.
