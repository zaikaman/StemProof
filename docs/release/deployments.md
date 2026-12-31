# Full Orbit deployment

The [public demo](https://stemproof.vercel.app/#listen) and Heroku backend (`stemproof-backend`) are deployed by [Deploy StemProof](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml). Check the latest run for active Vercel and Heroku deployment IDs. See [the release rehearsal](testing.md) for the checks performed.

**Stellar Testnet** · `testnet-p30-20261229-plonk` · [CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD)

| Property | Reviewed value |
| --- | --- |
| Contract creation ledger | 6498751 |
| Optimized WASM SHA-256 | `681f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6` |
| Registered PLONK verification key SHA-256 | `5e017f96833e0d5599f15dfac6ee6ae5597f325e30523350876dbd42681827d0` |
| Registration ledger | 6498772 |
| Governance | Two required signatures, both keys held by the demo operator |

Compare the [deployment record](../../fixtures/trust/v4-deployment.json) with the [live catalog capabilities](https://stemproof.vercel.app/api/v3/capabilities), [contract build](../../scripts/build-contract.ps1) and [ledger transactions](transactions.md). The base workspace identity is distinct from the Studio checkout. Use the catalog profile for new marketplace transactions.

## Verified build provenance

The [Attest Contracts](https://github.com/zaikaman/StemProof/actions/workflows/attest-contracts.yml) workflow rebuilds the unified v4 contract on Windows with pinned Rust `1.93.0` and Stellar CLI `30.0.1` and signs SLSA build provenance with `actions/attest-build-provenance` (Sigstore/GitHub Artifact Attestations). Each artifact is attested in its own step so `subject[0].digest.sha256` matches the WASM directly (as required by Stellar Lab SEP-55 verification).

- **Live `CBZMR5ON...` (`681f48c...`):** verify the exact bytecode currently deployed on Stellar Testnet against this repository ([`Attest Contracts` run `52929397139`](https://github.com/zaikaman/StemProof/actions/runs/52929397139)):

```sh
stellar contract fetch --id CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD --network testnet --out-file cbzmr5on.wasm
gh attestation verify cbzmr5on.wasm --repo zaikaman/StemProof
```

  Attestation API: `https://api.github.com/repos/zaikaman/StemProof/attestations/sha256:681f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6`.

- **Stellar Lab SEP-55 status:** the currently deployed bytecode at ledger `6498751` only embeds `rsver`, `rssdkver`, and `cliver` in `contractmetav0` (no `source_repo` entry), so Stellar Lab reports an unverified build until a 2-of-2 governance upgrade or fresh deployment promotes the `source_repo`-tagged build. Passing `-SourceRepo github:zaikaman/StemProof` to [`scripts/build-contract.ps1`](../../scripts/build-contract.ps1) emits `target/v4-verified/stemproof_arrangement_checkout.wasm` with identical ABI (`contracts/arrangement/abi-v4.json`) and `contractmetav0` entry `source_repo=github:zaikaman/StemProof`, attested in the same workflow for promotion via [governed upgrades](../operations/fleet-upgrades.md).

The [WAV review policy](../../fixtures/orbit/trust/policy.json) includes the demo signer roster. The [private proof policy](../../fixtures/trust/v4-policy.json) pins the PLONK verification key. Both use the [validator snapshot](../../fixtures/trust/validators.toml). Use a separately authenticated trust source outside this demonstration. [Key operations](../operations/plonk.md).
