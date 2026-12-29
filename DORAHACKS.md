# StemProof | Stellar Hacks Full Orbit

[Live demo](https://stemproof.vercel.app/#listen) · [Source and setup](https://github.com/zaikaman/StemProof#how-to-run) · [Testnet evidence](docs/release/transactions.md)

A producer pays the musicians in a single Soroban checkout. An editor receives two identical-sounding WAVs and must choose which one can run in the client’s campaign. StemProof checks the signed permissions, samples and payment evidence offline, then exports a report the editor can hand to the client.

## Judge walkthrough

Run `pnpm demo` with Node 24 and pnpm 10.22.0 or open the live demo. No wallet, account or secrets required for replay.

1. Play the two masters. Switch mid-song and open Master A’s receipt. The three musicians received 2, 3 and 4 Testnet XLM in one checkout.
2. Select **Check both licenses**. Master A passes for Northstar Spring. Master B reports `CAMPAIGN_MISMATCH`.
3. Select **Try another campaign**, then **Northstar Winter**. Master B now passes. Both payments still pass. Download the matching PDF or the JSON report.
4. Change one sample in B. Audio fails while settlement still passes. Restore the sample.
5. Use **Review offline** to download both WAVs, the review kit, the two briefs (switch campaigns to get each) and the offline verifier. Disconnect, open the downloaded HTML in Chromium and load the WAVs, kit and one brief together. Replace just the brief to repeat the decision.

## Evidence by criterion

| Criterion | What to check |
| --- | --- |
| Working product · 30 | [Spring checkout](docs/release/spring-trace.md) pays three musicians. Repeat the check in the downloaded verifier with the network disconnected. |
| Innovation · 25 | Two valid purchases produce identical stereo samples. The brief changes the passing master. [PLONK compliance](docs/acceptance/zk-compliance.md) also checks a private license without handing over the agreement. |
| Market fit · 25 | An editor can reject the wrong campaign, verify the authorized six-second Spring cut and send the matched report to a client. [Delivery workflow](docs/guides/campaign-workflow.md) |
| Code quality · 20 | [Run the checks](docs/release/testing.md), change a sample and substitute the wrong private brief. Inspect [key governance](docs/operations/plonk.md) and [trust assumptions](docs/threats.md). |

## Stellar Testnet

[CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD)

| Testnet action | Ledger | Fee in stroops | Stellar Expert transaction |
| --- | ---: | ---: | --- |
| WASM upload | 6498745 | 47982677 | [f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95](https://stellar.expert/explorer/testnet/tx/f4c6b6fbe7576bbd5c5100a8f8611c757a1a62ade8866429512d14748bea8c95) |
| Checkout deployment | 6498751 | 110006 | [e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b](https://stellar.expert/explorer/testnet/tx/e5989423f3ac7799fec21534720bd6f88572881eaae43b30c1b4b2fa8cce995b) |
| PLONK key registration | 6498772 | 219690 | [f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d](https://stellar.expert/explorer/testnet/tx/f73621b75b37c2d3543f11faf27d57abc243dd739a9125dff87598459baa5c7d) |
| Spring | 6498893 | 72383 | [00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690](https://stellar.expert/explorer/testnet/tx/00dbcf3bd172e9c1e112bab6970b39ca57338f67445b867865cd961162e0f690) |
| Winter | 6498858 | 72535 | [ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f](https://stellar.expert/explorer/testnet/tx/ad4adb5b3cc099762ba98d93b9d7c1dc38236084961de1ea94fe5156829d508f) |
| Winter PLONK | 6498824 | 478109 | [a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9](https://stellar.expert/explorer/testnet/tx/a43e9fa10def3d282a166e96ef0879e642ce25fb271b521edff051cbc9623ef9) |
| Spring PLONK | 6498833 | 167547 | [e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805](https://stellar.expert/explorer/testnet/tx/e138aa30a8191796eb04e52560f89fa488f56c086d26cd81527f913bbc53d805) |

The player replays the two public purchases. The separate PLONK examples each license one recording. All transactions are project-controlled Testnet activity. The signing council has two keys under one operator. The Winter witness is public test data. No mainnet launch, external audit or independent adoption is claimed. The signed policy and validators are demo inputs. A real reviewer needs their own trusted copies and client brief.
