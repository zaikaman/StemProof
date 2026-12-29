# Private campaign compliance on Stellar Testnet

The [Spring and Winter receipts](../../fixtures/orbit/compliance) cover two separate confidential purchases of Golden Chords on the [current checkout](../release/deployments.md). The public three-musician WAV comparison is a different flow.

## Browser

In the downloaded verifier, open **Check private campaign compliance**. Supply the [Spring receipt](../../fixtures/orbit/compliance/spring.stpf) and the [Winter commitment](../../fixtures/orbit/compliance/winter.txt). Expect `ZK_INPUT_MISMATCH`. Switch to the [Spring commitment](../../fixtures/orbit/compliance/spring.txt) for `ZK_PROOF_MATCH`. Export the compliance PDF. A real client must supply the expected commitment independently.

## CLI

After the [source build](../release/testing.md), run from the repository root.

```powershell
$evidence = 'fixtures/orbit/compliance'
$trust = @('--policy','fixtures/trust/v4-policy.json','--validators','fixtures/trust/validators.toml')
./dist/stemproof.exe verify-compliance "$evidence/spring.stpf" --brief "$evidence/spring.txt" @trust
./dist/stemproof.exe verify-compliance "$evidence/winter.stpf" --brief "$evidence/winter.txt" @trust
./dist/stemproof.exe verify-compliance "$evidence/spring.stpf" --brief "$evidence/winter.txt" @trust
```

Expect two matches followed by an intentional nonzero exit for the wrong brief. The Spring ledger is 6498833 and Winter is 6498824. [Inspect both transactions](../release/transactions.md).

## What the reviewer learns

The proof binds the signed terms, price floor, granted rights, time window, encrypted amount and expected brief to the checkout context. The recipient needs a separate commitment from the client. Proof validity alone does not certify a payment or a WAV. The redacted handoff omits agreement text and the private opening. The Winter test witness is deliberately published separately to exercise local proof regeneration. Treat both demonstrations as public test data.

[Build and governance](../operations/plonk.md) · [Browser test](../../tests/e2e/zk-compliance.spec.ts) · [Offline verification tests](../../crates/verification/tests/plonk.rs)
