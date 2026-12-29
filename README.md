# StemProof

**Two identical mixes. Two valid payments. Which WAV can you send to the client?**

StemProof lets producers license stems, mix them in a multitrack studio and pay musicians in one Stellar checkout. Editors can check the delivered WAV offline against a client’s brief and send back a report explaining any mismatch.

[Play both masters](https://stemproof.vercel.app/#listen) · [Open Studio](https://stemproof.vercel.app/#studio) · [Verify a delivery](https://stemproof.vercel.app/#verify) · [Full Orbit submission](DORAHACKS.md)

[![Two masters sharing a 15-second waveform in StemProof](docs/demo/northstar-listen.png)](https://stemproof.vercel.app/#listen)

## How to run

Use Node.js 24, pnpm 10.22.0 and desktop Chromium. The packaged demo needs no dependency install, environment variables, database, account or wallet. After cloning you can disconnect.

```sh
git clone --depth 1 https://github.com/zaikaman/StemProof.git
cd StemProof
pnpm demo
```

The direct entry point is `node demo.mjs`. Open the printed loopback URL if your browser does not open automatically. Use `node demo.mjs -Check` for a file and route check, or `node demo.mjs -NoOpen -Port 5307` to choose a port. Stop with Ctrl+C. The [hosted demo](https://stemproof.vercel.app/#listen) also works without a wallet.

## See the difference

1. Play the two masters. Switch mid-song and open Master A’s receipt. The three musicians received 2, 3 and 4 Testnet XLM in one checkout.
2. Select **Check both licenses**. Master A passes for Northstar Spring. Master B reports `CAMPAIGN_MISMATCH`.
3. Select **Try another campaign**, then **Northstar Winter**. Master B now passes. Both payments still pass. Download the matching PDF or the JSON report.
4. Change one sample in B. Audio fails while settlement still passes. Restore the sample.
5. Use **Review offline** to download both WAVs, the review kit, the two briefs (switch campaigns to get each) and the offline verifier. Disconnect, open the downloaded HTML in Chromium and load the WAVs, kit and one brief together. Replace just the brief to repeat the decision.

The player replays certified purchases from **Stellar Testnet, 29 December 2026**. It never submits a transaction. The audition catalog in the local demo is read-only. The hosted Studio’s connected checkout requires a Testnet wallet and network access.

| Client brief | [Master A](fixtures/orbit/masters/a.wav) | [Master B](fixtures/orbit/masters/b.wav) | Musicians paid |
| --- | --- | --- | --- |
| [Spring](fixtures/orbit/briefs/a.json) | Pass | Wrong campaign | Both |
| [Winter](fixtures/orbit/briefs/b.json) | Wrong campaign | Pass | Both |

A payment explorer shows who got paid. A waveform comparison shows that the audio matches. An editor needs to know which signed grant covers this delivery. StemProof checks the audio, signatures, scope and settlement separately. The [six-second cut](fixtures/orbit/masters/recut.wav) uses the Spring purchase’s trim permission. [Trace the three payouts](docs/release/spring-trace.md).

## Private campaign compliance

In the downloaded verifier, open **Check private campaign compliance**. Supply the [Spring receipt](fixtures/orbit/compliance/spring.stpf) and the [Winter commitment](fixtures/orbit/compliance/winter.txt). Expect `ZK_INPUT_MISMATCH`. Switch to the [Spring commitment](fixtures/orbit/compliance/spring.txt) for `ZK_PROOF_MATCH`. Export the compliance PDF. A real client must supply the expected commitment independently.

The two redacted examples are separate single-recording purchases using PLONK on the same checkout contract. The two three-musician WAVs use public XLM transfers. The verifier checks the private proof against certified settlement and the supplied commitment. That check alone cannot authenticate a WAV. [Reproduce the CLI checks](docs/acceptance/zk-compliance.md).

## Stellar Testnet evidence

Checkout [CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD)

| Testnet action | Ledger | Fee in stroops | Stellar Expert transaction |
| --- | ---: | ---: | --- |
| WASM upload | 6498745 | 47982677 | [f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95](https://stellar.expert/explorer/testnet/tx/f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95) |
| Checkout deployment | 6498751 | 110006 | [e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b](https://stellar.expert/explorer/testnet/tx/e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b) |
| PLONK key registration | 6498772 | 219690 | [f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d](https://stellar.expert/explorer/testnet/tx/f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d) |
| Spring | 6498893 | 72383 | [00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690](https://stellar.expert/explorer/testnet/tx/00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690) |
| Winter | 6498858 | 72535 | [ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f](https://stellar.expert/explorer/testnet/tx/ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f) |
| Winter PLONK | 6498824 | 478109 | [a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9](https://stellar.expert/explorer/testnet/tx/a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9) |
| Spring PLONK | 6498833 | 167547 | [e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805](https://stellar.expert/explorer/testnet/tx/e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805) |

Run `pnpm verify:testnet` online to check the contract and seven transactions. Add `--hosted` to include the backend and website capability checks. [Deployment pins](fixtures/trust/v4-deployment.json) · [Evidence manifest](fixtures/orbit/index.json) · [Verification procedure](docs/release/transactions.md).

## Architecture

- [Studio](apps/studio) renders the mix and builds the checkout. [Soroban](contracts/arrangement) validates grants and settles the order atomically.
- [Workspace service](apps/workspace-service) coordinates catalog, review and recovery. [Connected deployment](docs/operations/vercel-heroku.md) lists environment requirements. Keep credentials outside the repo.
- [Rust verifier](crates/verification) powers the CLI and browser WASM. The [offline verifier](apps/verifier) works from local files. The [SDK](sdk/README.md) supports automated intake.
- [PLONK setup and key governance](docs/operations/plonk.md) covers the universal public setup, circuit build, key registration and rollback. [Source builds and test commands](docs/release/testing.md) cover the demo package and CI.

## Trust assumptions

All rehearsal accounts and both governance keys are project-controlled. The examples demonstrate execution and verification, with no claim of independent operators or customer adoption. Treat the supplied policy and validator list as demo trust inputs. Obtain them independently for real deliveries. Signatures establish control of keys. Copyright ownership, undisclosed samples and legal clearance require separate review.

Private inputs stay on the prover’s device during proving. The Winter test vector deliberately publishes its synthetic witness for reproducibility. Never publish real witnesses. The verifier has no independent security audit. **Testnet only.** [Threat model](docs/threats.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [Bundled notices](demo/notices.zip).
