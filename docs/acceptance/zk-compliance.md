# Private campaign compliance on Stellar Testnet

On 27 December 2026 one operator used two project-controlled wallets in separate Chromium contexts. A musician signed an encrypted offer for Golden Chords. The buyer saved a brief commitment before payment, cancelled and restarted local proof generation, signed the checkout, waited for the archive, generated a fresh proof and saved a redacted receipt. The pre-payment and post-payment commitment files matched byte for byte. The workspace used disposable PostgreSQL and private local object storage. A separate Docker run exercised the R2 adapter against disposable RustFS, including the binary content type, an exact proof round trip and removal. No production bucket was used.

## Replay the Studio export offline

From a built checkout, disconnect the network and open `dist/verifier.html`. Expand **Check private campaign compliance**. Select [studio.stpf](../../fixtures/compliance/studio.stpf) and the [pre-payment commitment](../../fixtures/compliance/studio.txt). Expect **Pass** and `ZK_PROOF_MATCH`, ledger 6458143, the recording digest, permitted edits, order and transaction. Download the compliance PDF. Replace only the commitment with [brief.txt](../../fixtures/compliance/brief.txt). Expect `ZK_INPUT_MISMATCH`. Select [checkout.stpf](../../fixtures/compliance/checkout.stpf) with that second commitment to see a different successful purchase of the same recording.

```powershell
$dir = 'fixtures/compliance'
./dist/stemproof.exe verify-compliance "$dir/studio.stpf" --brief "$dir/studio.txt" --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-compliance "$dir/checkout.stpf" --brief "$dir/brief.txt" --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
./dist/stemproof.exe verify-compliance "$dir/studio.stpf" --brief "$dir/brief.txt" --policy fixtures/compliance/policy.json --validators fixtures/trust/validators.toml
```

The first two calls exit 0. The last deliberately exits 1. The packed SDK exposes `verifyCompliance(bytes, commitmentHex, { policy, validators })`. WASM exposes `reviewCompliance(bytes, commitmentHex, policy, validators)` as JSON. CLI, WASM, the browser and SDK use the same verifier. A changed proof byte at offset 707 yields `ZK_PROOF_INVALID`. Changing key byte 4 yields `ZK_VK_UNTRUSTED`. Changing order byte 100 yields `ZK_INPUT_MISMATCH`. These are historical certificates. Replaying them requires no RPC, wallet, private opening or proving key.

## Testnet evidence

The checkout is [CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK](https://stellar.expert/explorer/testnet/contract/CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK). Its optimized WASM SHA-256 is `509a724bb838c30119ca5bd873ee4ac0c415411540bf82ced0ec833ff96cdf92`. The registered vkHash is `06e2a542666a70fb520496399ba67deaa847f6cf1e53f554f045da3549448dcc`.

| Transaction | Ledger | CPU instruction budget | Charged fee in stroops |
| --- | ---: | ---: | ---: |
| [Upload](https://stellar.expert/explorer/testnet/tx/2f2a123230862903aecc876dba22dd8f6b80263e82e9e7acc1e4075f259400ce) | 6457867 | 22,722,768 | 19,707,709 |
| [Deploy](https://stellar.expert/explorer/testnet/tx/09a6d2aec33d5dd0ec7a83ca38688a1fcec798bc91f8f42bc7ee476c8fe814c7) | 6457868 | 1,259,326 | 28,447 |
| [FleetAdmin register_zk_vk](https://stellar.expert/explorer/testnet/tx/9ef1d076ce7e6431e5744ecb05d51cb0cb2524fd86b884cb27f6604fd5299b0c) | 6457869 | 939,670 | 128,276 |
| [Browser worker and adapter checkout](https://stellar.expert/explorer/testnet/tx/727f8c009ce381ce0c1140f18f2d1c19428d37f3d79c27a2d3b026d3003c2ef0) | 6457896 | 161,817,062 | 151,289 |
| [First Studio checkout](https://stellar.expert/explorer/testnet/tx/9c277175ecefc6e8456b270eb44bc831a48c855f84b350d476f3b5b5a30179d3) | 6458022 | 161,817,062 | 151,289 |
| [Final Studio checkout](https://stellar.expert/explorer/testnet/tx/0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674) | 6458143 | 161,786,918 | 151,280 |

CPU is the Soroban resource budget from transaction data. It includes the encrypted token call. Actual CPU consumed by the pairing alone was not measured. Fees come from the transaction result, in Testnet stroops, independent of the private license payment. Preflight rejected an altered order, terms and rights with contract error 19 and a changed brief with error 18.

## Repeat a live checkout

1. Follow the [encrypted transfer rehearsal](zk-confidential.md) for wallet registration, funding and local preparation of a **fresh** transfer. Never reuse an opening, transfer or order. Use the Testnet workspace with the hosted receipt collector and an archive-capable exnode. Migration 011 adds private proof metadata without changing checksum-pinned migration 009.
2. Request permission for a recording. In the musician inbox choose **Encrypted ERC-7984** and **Require a private campaign proof**. Enter a positive minimum no greater than the fee and a use time in the validity interval. Check the opening, back it up and sign the reply.
3. Use **Download brief commitment** from the signed request before payment. Have the client retain it over an authenticated channel. The commitment copied from an export alone cannot establish which campaign a client intended.
4. In the buyer inbox check the same transfer and opening. Choose **Prepare campaign proof**, then **Generate proof**. Close the dialog and sign the payment. While the archive catches up, use **Check settlement**. A retry uses the saved transaction hash.
5. Open **Redacted compliance export**. Regenerate to randomize the proof, download the file and optionally sign **Save proof privately**. The service verifies a single-use challenge bound to the wallet, network, epoch, order and payload digest. It verifies the certified payer and stores only the 708-byte section under a private object key. The first successful write wins.

## Audit boundaries

- The [circuit](../../circuits/private-terms/compliance.circom) proves a positive fee floor, the exact opening of the encrypted transfer point, a permitted subset of edit flags, and a use time in the half-open signed interval. The final Studio flow hashes both 128-bit limbs of each digest with Poseidon before forming the salted campaign and terms commitments. The earlier rehearsals used a shorter digest mapping. Each historical receipt must be paired with its original commitment.
- Poseidon runs inside the proven circuit. The musician signs the terms commitment. Soroban checks the pinned key and BN254 pairing before settlement. The statement binds network, contract, order and grant via two SHA-256 limbs. The offline verifier checks the independent brief, the [Testnet policy](../../fixtures/compliance/policy.json) for ledgers 6457869 through 6957869, the Externalize certificate, transaction inclusion, invocation, events and return digest. A fresh proof must preserve the entire certified public statement. The bounded ZKPF section precedes the separately bounded CONF and certificate.
- Wallets, dates, granted flags, identifiers and recording digest remain public. The export excludes the fee, floor, client name, agreement and view key. It covers one encrypted payment. Verify audio, ownership and any delivered mix separately. This complements the three-musician WAV checkout.
- **Testnet only.** The Groth16 parameters use fresh single-operator setup contributions. There has been no independent ceremony or security audit. The build reproduces the circuit and verification key from pinned artifacts. It does not recreate secret setup randomness. The [manifest](../../circuits/private-terms/vk-manifest.json) records the hashes. The demo witness in `circuits/private-terms/tests/input.json` deliberately opens the first adapter payment for reproducible browser tests. The Studio fixture has no published opening. Never send a witness or view key with the redacted file.
- The project uses circomlib and snarkjs under their GPL licenses. Keep their notices and source available when distributing the prover. Verify the locked versions in `pnpm-lock.yaml`.

## Rebuild and test

```powershell
pnpm install --frozen-lockfile
./circuits/private-terms/build.ps1
pnpm build
cargo test --locked -p stemproof-arrangement-checkout test_zk
cargo test --locked -p stemproof-verification --test zk
pnpm exec vitest run tests/service/zk-compliance.test.ts apps/studio/src/catalog/zkProver.test.ts
pnpm exec playwright test tests/e2e/zk-compliance.spec.ts tests/e2e/confidential-erc7984.spec.ts --workers=1
```

The two receipts let judges check a working payment, switch the client's campaign offline and export a redacted review. The cost is a separate Testnet deployment, proving assets and setup trust. Key pins, negative tests, atomic transfer checks and offline parity make those tradeoffs visible without changing the public checkout.
