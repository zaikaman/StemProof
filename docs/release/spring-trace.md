# Why Spring fails the Winter brief

An editor receives [Master A](../../fixtures/masters/a.wav) for Northstar Winter. The WAV plays the right mix. Its three musicians were paid. The signed grants cover Spring.

Replay the [historical Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) from ledger **6301558**. The transaction hash is `dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761`. The project controls the demo wallets. This exercise submits nothing.

After the [source build](../../README.md#how-to-run), run these commands from the repository root without a network connection.

```powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
./dist/stemproof.exe proof fixtures/receipts/a/order.json --proof fixtures/receipts/a/proof.json @trust
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json @trust --json
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/b.json @trust --json
```

| Evidence | What the code checks | Regression test |
| --- | --- | --- |
| [Spring brief](../../fixtures/briefs/a.json) | [Scope](../../crates/verification/src/scope.rs) uses the client's independent campaign and recipient IDs. A label alone cannot establish intent. | [Same label, different IDs](../../crates/verification/tests/scope.rs) |
| [Signed order](../../fixtures/receipts/a/order.json) | [Grant validation](../../contracts/checkout/src/validate.rs) checks the musician signatures, allowed uses, price and validity window. | [Bad signature before payment](../../contracts/checkout/src/test.rs) |
| [Guided-pair deployment](../../fixtures/trust/deployment.json) | [Checkout](../../contracts/checkout/src/lib.rs) requires payer authorization. The order ID is `21db3998468f1080ef90b566b19898d7d96ad615af0c7a197c03123e65451661`. | [Exact transfer authorization](../../contracts/checkout/src/test_atomicity.rs) |
| [Payout accounts](../../README.md#follow-one-checkout-to-three-musicians) | [Settlement](../../contracts/checkout/src/settle.rs) pays drums 2, bass 3 and keys 4 Test XLM. A rejected transfer rolls back the marker and all balance changes. | [Rollback and replay](../../contracts/checkout/src/test.rs) |
| [Ledger proof](../../fixtures/receipts/a/proof.json) | [Verification](../../crates/verification/src/settlement.rs) binds the transaction, invocation, returned order digest and [ordered transfer and settled events](../../crates/verification/src/transfers.rs) to the purchase. Substituting Winter's proof gives `WRONG_ORDER`. | [Certified pair](../../crates/verification/tests/settlement.rs) and [event ordering](../../crates/verification/tests/events.rs) |
| [Delivered WAV](../../fixtures/masters/a.wav) | [Reproduction](../../crates/verification/src/reproduce.rs) checks the source material and mix against the delivered audio. | [Master, source and recipe changes](../../crates/verification/tests/gaps.rs) |
| [Winter brief](../../fixtures/briefs/b.json) | [Scope](../../crates/verification/src/scope.rs) reports `CAMPAIGN_MISMATCH` for each of the three slots. | [Campaign comparison](../../crates/verification/tests/scope.rs) |

Compare the JSON reports. Only the brief changed. The overall result changes from `pass` to `fail` while settlement still passes and `context.txHash` and `context.transfers` stay identical. Deliver [Master B](../../fixtures/masters/b.wav) for Winter. Its separate purchase is recorded in ledger 6301576.

The client must trust the [policy and validators](../../README.md#trust-assumptions) independently of the sender. A valid payment alone cannot establish ownership of a recording.
