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

The [WAV review policy](../../fixtures/orbit/trust/policy.json) includes the demo signer roster. The [private proof policy](../../fixtures/trust/v4-policy.json) pins the PLONK verification key. Both use the [validator snapshot](../../fixtures/trust/validators.toml). Use a separately authenticated trust source outside this demonstration. [Key operations](../operations/plonk.md).
