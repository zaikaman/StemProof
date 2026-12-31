# Full Orbit submission checklist

## Verified release

- **Source:** `main` branch ([commit history](https://github.com/zaikaman/StemProof/commits/main)).
- **CI verification:** [Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) records revision-specific job outcomes, test counts, coverage, mutation scores and independent rebuild checksums (`stemproof-build` with `dist/SHA256SUMS`, `build-manifest.json` and the `reproduce-*` partials). See [testing.md](testing.md) to run checks locally.
- **Production deployment:** [Deploy StemProof](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml) deploys verified `main` revisions to [https://stemproof.vercel.app/#listen](https://stemproof.vercel.app/#listen) and the Heroku backend (`stemproof-backend`). Check the latest workflow run for current Vercel and Heroku deployment IDs.
- **Stellar Testnet (`testnet-p30-20261231-plonk`):** Checkout contract [CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD) (creation ledger `6536626`, SEP-55 Verified Build `4ed0eae9c2c5218d32287354d61974fdc10f5713d22a454ab0ee90b7573a0ad4`), registered PLONK VK SHA-256 `5e017f96833e0d5599f15dfac6ee6ae5597f325e30523350876dbd42681827d0` (ledger `6536627`), 13 transaction hashes in [transactions.md](transactions.md) and [v4-deployment.json](../../fixtures/trust/v4-deployment.json).
- **Demo package:** Checksums for `browser.json.gz` and `notices.zip` live in [`demo/SHA256SUMS`](../../demo/SHA256SUMS).
- **Scope and limits:** Testnet only. One operator controls demo accounts and both governance keys. The Winter PLONK witness is public test data. PLONK uses a public universal setup. No independent security audit. DoraHacks entry: [https://dorahacks.io/build/57105](https://dorahacks.io/build/57105) (see [submission.md](submission.md)).

### Verified build artifacts

Do not duplicate build sizes or SHA-256 digests in this file. Every [Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) run generates and uploads `dist/SHA256SUMS`, `build-manifest.json`, `windows-quality-partial`, `reproduce-windows-partial` and `reproduce-contracts-partial` alongside the built binaries, offline HTML bundles, SDK tarball, Soroban WASM artifacts and lockfiles. Compare downloaded outputs against the checksums from the matching workflow run.

## Submission checks

- Check the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) before submission. Publish the reviewed source on main and confirm anonymous access to the submitted revision.
- From a clean checkout, run `node demo.mjs -Check` and `pnpm demo`. Follow the [rehearsal](../demo/rehearsal.md) without a wallet. Check the two campaigns, one-sample change, six-second cut, three transfers, exported PDF and offline private proof.
- Run [source tests](testing.md), confirm CI on the submitted commit and compare the package checksums. Review licenses, secret scanning and [key governance](../operations/plonk.md).
- Run `node scripts/verify-testnet.mjs --hosted` and open the [seven transaction links](transactions.md). Check the [hosted demo](https://stemproof.vercel.app/#listen) from a new session.
- Use [the submission text](../../DORAHACKS.md). Label the network as Testnet and distinguish replay from connected checkout. Disclose project-controlled accounts, the public test witness and outstanding independent review. Omit recordings that show a different release.

## Interrupted order on Stellar Testnet

Before a live recovery rehearsal use [the isolated recovery procedure](../acceptance/gate-a-recovery.md). Never reset production data. Restore a paid order by its original identity and transaction hash. A replay is not a second checkout.

## Earlier release records

Prior audits, artifact checksums and deployment runs are tracked in [Git commit history](https://github.com/zaikaman/StemProof/commits/main), [Verify StemProof runs](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) and [Deploy StemProof runs](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml) rather than pinned in this file.
