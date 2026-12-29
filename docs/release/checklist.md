# Full Orbit submission checklist

## Verified release

- **Revision:** [`08b3c2caf5de3272d49bd98d0147c206dfd69da7`](https://github.com/zaikaman/StemProof/commit/08b3c2caf5de3272d49bd98d0147c206dfd69da7) (`08b3c2c`, 29 December 2026) on `main`.
- **CI verification:** [Verify StemProof run `52475973843`](https://github.com/zaikaman/StemProof/actions/runs/52475973843) passed 49/49 jobs (`2026-12-29T07:49:26Z` to `2026-12-29T07:59:30Z`), including independent Windows rebuild matching all 11 SHA-256 entries under opposite `core.autocrlf` settings. See [testing.md](testing.md) for suite, coverage and mutation figures.
- **Production deployment:** [Deploy StemProof run `52477459364`](https://github.com/zaikaman/StemProof/actions/runs/52477459364) succeeded — Vercel deployment `dpl_2sS9kHrggCBEnAMa69vYVZQNuSHD` ([https://stemproof.vercel.app/#listen](https://stemproof.vercel.app/#listen)) and Heroku `stemproof-backend` release `41b8cf87-7844-45b2-8cef-76bd194dbb2b` (build `0bd75a67-bdee-4191-b867-3d7e9f7a8774`, `/ready` passed). Earlier local-tree deployment details are in [deployments.md](deployments.md).
- **Stellar Testnet (`testnet-p30-20261229-plonk`):** Checkout contract [CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD) (creation ledger `6498751`), registered PLONK VK SHA-256 `5e017f96833e0d5599f15dfac6ee6ae5597f325e30523350876dbd42681827d0` (ledger `6498772`), seven transaction hashes in [transactions.md](transactions.md) and [v4-deployment.json](../../fixtures/trust/v4-deployment.json).
- **Demo package ([`demo/SHA256SUMS`](../../demo/SHA256SUMS)):** `browser.json.gz` `b30f265555b72726497e14a665be99e6377c3d4cea95f828691d4b806eca9e5e`; `notices.zip` `482c274a687e3682974e5c2554bef485eaba20c01e19eb72a61384b047fcdd0d`.
- **Scope and limits:** Testnet only. One operator controls demo accounts and both governance keys. The Winter PLONK witness is public test data. PLONK uses a public universal setup. No independent security audit. DoraHacks entry: [https://dorahacks.io/build/57105](https://dorahacks.io/build/57105) (see [submission.md](submission.md)).

### Verified build artifacts (`08b3c2c` · run `52475973843`)

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `dist/stemproof.exe` | 1399808 | `84b3b2ea9e87f19580bd3577a2e653031727662241be42866a9093d3c2c78290` |
| `generated/stemproof_bg.wasm` | 2272069 | `1a1efaf9f3101250416aeda371d4a1aa60a7463f148fc7d3c0d9be33b52958a9` |
| `dist/verifier.html` | 13691674 | `7c003e344ba971ac604291ac2336785a29eef28ef7e52f2add48d591667f2951` |
| `dist/studio-offline.html` | 3671695 | `d18a3c74f22b48d915b5331756a0adb5ef88d6b24ebf223379f2aa1cb7c628c8` |
| `dist/integrations/verify.tgz` | 1369160 | `fdb86685052c0e5b233250225fa36fcb9806f8b0d0ab51ecb1cb9e179b39364e` |
| `target/wasm32v1-none/release/stemproof_checkout.wasm` | 8858 | `b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115` |
| `target/wasm32v1-none/release/stemproof_arrangement_checkout.wasm` | 8793 | `0be385d35aa132b0c0e3e9f54b71f4354d27cd57037ea21a6b29a549573f88df` |
| `target/private-offers/stemproof_arrangement_checkout.wasm` | 9334 | `eb70f7c8e3ea825cba82944343885e017518dac70c812d271a6d0bf1ddc6dd25` |
| `target/v4/stemproof_arrangement_checkout.wasm` | 35676 | `681f48c116fad2e592c5f945fa198bc4a134cd76abb801f2733111d0441562f6` |
| `pnpm-lock.yaml` | 185451 | `411d9e341887c16066286cae42efac69ce7d481f2c5b3adc51bd25cb5361bfcf` |
| `Cargo.lock` | 65555 | `692c7cdabe0ab3d810aeaa60cda72bdc9649a3a789e3ba5712c98bdaafb83f3a` |

## Submission checks

- Check the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) before submission. Publish the reviewed source on main and confirm anonymous access to the submitted revision.
- From a clean checkout, run `node demo.mjs -Check` and `pnpm demo`. Follow the [rehearsal](../demo/rehearsal.md) without a wallet. Check the two campaigns, one-sample change, six-second cut, three transfers, exported PDF and offline private proof.
- Run [source tests](testing.md), confirm CI on the submitted commit and compare the package checksums. Review licenses, secret scanning and [key governance](../operations/plonk.md).
- Run `node scripts/verify-testnet.mjs --hosted` and open the [seven transaction links](transactions.md). Check the [hosted demo](https://stemproof.vercel.app/#listen) from a new session.
- Use [the submission text](../../DORAHACKS.md). Label the network as Testnet and distinguish replay from connected checkout. Disclose project-controlled accounts, the public test witness and outstanding independent review. Omit recordings that show a different release.

## Interrupted order on Stellar Testnet

Before a live recovery rehearsal use [the isolated recovery procedure](../acceptance/gate-a-recovery.md). Never reset production data. Restore a paid order by its original identity and transaction hash. A replay is not a second checkout.

## Earlier release records

Dated audits and local-candidate hashes from prior revisions are preserved in the archived pre-`41b8d7e` snapshot [`31c6d1b:docs/release/checklist.md`](https://github.com/zaikaman/StemProof/blob/31c6d1bbec97e3750fa4ccc2794c8cad0e48720a/docs/release/checklist.md):

- **28 December 2026 (`dfefa8d`):** [Verify `52303747224`](https://github.com/zaikaman/StemProof/actions/runs/52303747224) / [Deploy `52305225197`](https://github.com/zaikaman/StemProof/actions/runs/52305225197).
- **27 December 2026 (`d21b65a`):** Phase 12 audit — [Verify `52119791953`](https://github.com/zaikaman/StemProof/actions/runs/52119791953) / [Deploy `52120765665`](https://github.com/zaikaman/StemProof/actions/runs/52120765665).
- **15 December 2026 (`ddc4c1d8`):** Local candidate `dist/release-59112489-a875-4292-9711-2b517b93706e` (`SHA256SUMS` `4e4e381c9eaaa89fbc6e515e3909c3afcaa578279658c7d8d3803e73c0d54070`, source manifests `51ce2a80...` and `46222486...`), see [Local inventory](https://github.com/zaikaman/StemProof/blob/31c6d1bbec97e3750fa4ccc2794c8cad0e48720a/docs/release/checklist.md#local-inventory).
