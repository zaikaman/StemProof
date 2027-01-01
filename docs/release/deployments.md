# Full Orbit deployment

The [public demo](https://stemproof.vercel.app/#listen) and Heroku backend (`stemproof-backend`) are deployed by [Deploy StemProof](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml). Check the latest run for active Vercel and Heroku deployment IDs. See [the release rehearsal](testing.md) for the checks performed.

**Stellar Testnet** · `testnet-p30-20261231-plonk` · [CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD)

| Property | Reviewed value |
| --- | --- |
| Contract creation ledger | 6536626 |
| Optimized WASM SHA-256 | `4ed0eae9c2c5218d32287354d61974fdc10f5713d22a454ab0ee90b7573a0ad4` |
| Registered PLONK verification key SHA-256 | `5e017f96833e0d5599f15dfac6ee6ae5597f325e30523350876dbd42681827d0` |
| Registration ledger | 6536627 |
| Governance | Two required signatures, both keys held by the demo operator |

Compare the [deployment record](../../fixtures/trust/v4-deployment.json) with the [live catalog capabilities](https://stemproof.vercel.app/api/v3/capabilities), [contract build](../../scripts/build-contract.ps1) and [ledger transactions](transactions.md). The base workspace identity is distinct from the Studio checkout. Use the catalog profile for new marketplace transactions.

## Verified build provenance

The [Attest Contracts](https://github.com/zaikaman/StemProof/actions/workflows/attest-contracts.yml) workflow rebuilds the unified v4 contract on Windows with pinned Rust `1.93.0` and Stellar CLI `30.0.1`, embeds `contractmetav0.source_repo=github:zaikaman/StemProof`, and signs SLSA build provenance with `actions/attest-build-provenance` (Sigstore/GitHub Artifact Attestations). Each artifact is attested in its own step so `subject[0].digest.sha256` matches the WASM directly (as required by Stellar Lab SEP-55 verification).

- **Live `CC4NM2E7...` (`4ed0eae9...`):** `source_repo`-tagged build attested in [`Attest Contracts` run `53130832637`](https://github.com/zaikaman/StemProof/actions/runs/53130832637) (`v1.2.6`; identical `contracts/`, `crates/`, and `circuits/` sources to the original `v1.2.1` deployment run `52937983691` on `d6679ca`). Stellar Lab ([contract explorer](https://lab.stellar.org/r/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD)) verifies `contractmetav0.source_repo=github:zaikaman/StemProof` against GitHub Artifact Attestations:

```sh
stellar contract fetch --id CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD --network testnet --out-file cc4nm2e7.wasm
gh attestation verify cc4nm2e7.wasm --repo zaikaman/StemProof
```

  Attestation API: `https://api.github.com/repos/zaikaman/StemProof/attestations/sha256:4ed0eae9c2c5218d32287354d61974fdc10f5713d22a454ab0ee90b7573a0ad4`.

- **Prior pre-SEP-55 deployment (`CBZMR5ON...`, recovery-only):** ledger `6498751`, WASM SHA-256 `681f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6` (last attested in prior `v1.2.0` run `52929397139`, retained in `HISTORICAL_PLONK` for historical replay only; no `source_repo` metadata entry). Passing `-SourceRepo github:zaikaman/StemProof` (now the default) to [`scripts/build-contract.ps1`](../../scripts/build-contract.ps1) builds `target/v4/stemproof_arrangement_checkout.wasm` with identical ABI (`contracts/arrangement/abi-v4.json`).

The [WAV review policy](../../fixtures/orbit/trust/policy.json) includes the demo signer roster. The [private proof policy](../../fixtures/trust/v4-policy.json) pins the PLONK verification key. Both use the [validator snapshot](../../fixtures/trust/validators.toml). Use a separately authenticated trust source outside this demonstration. [Key operations](../operations/plonk.md).
