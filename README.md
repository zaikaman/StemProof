# StemProof

Two ads can sound identical and have different licenses. StemProof lets an editor compare the signed terms with a client's brief, reproduce the exact mix and verify three Stellar payments from a WAV on a disconnected computer.

**Local testnet candidate.** The example purchases are genuine, team-controlled transactions from December 15, 2026. The demo uses synthetic drums, bass and keys. No mainnet spend or fresh payment is required.

## Start in the app

Choose **Try interactive demo** on the landing page to compare two historical masters without an account or wallet. **Open StemProof** takes you to Home, where **Try the example** starts the same replay. The example's reference files are for this exercise only. Starting your own review clears them.

Use **Projects** to start with local recordings, **Requests** to review an offer and **Editor** to create a permitted shorter cut. **Help** works in the downloaded tools too. **Team** supports local handoffs and [optional hosted collaboration](apps/workspace-service/README.md). Local projects belong to the browser profile.

Hosted Team uses a Stellar Testnet wallet with message signing. Connect and sign in, then open **Team → People** to create a single-use link. Send it privately through your usual messaging app. Anyone with the link can claim the role once within 24 hours. Choose **Wallet address** to restrict acceptance to a specific wallet and tell the recipient to check **Inbox**. Keep your wallet safe. StemProof cannot recover lost accounts.

For hosted Team features, copy [`.env.example`](.env.example) to `.env` in the repository root and follow the [workspace setup](apps/workspace-service/README.md#run). The offline demo needs no credentials.

See [Vercel and Heroku deployment](docs/operations/vercel-heroku.md) for the combined site and workspace API.

## Try the demo

On Windows x64 install PowerShell 7, the MSVC build tools and Windows SDK, Rust 1.93.0 with the repository targets, Node 24, pnpm 10.22.0, Stellar CLI 30.0.1 and wasm-bindgen 0.2.130. Follow the [toolchain checks](docs/build/toolchain.md) for exact hashes. Prepare the caches once.

~~~powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
~~~

Start from the repository root.

~~~powershell
pnpm demo
~~~

The guided comparison opens directly. Listen to **Master A** and **Master B**. Choose **Inspect payments** to see one historical Stellar testnet checkout paying three musicians, then close the panel and choose **Check both licenses**. Master A matches Campaign A.

Choose **Try another campaign**, then **Campaign B**. Master B now matches. Disconnect with the page open and switch campaigns again. Both purchases still pass payment verification. Choose **Change one sample** to edit a local copy of the matching WAV. Its audio check fails while both payments still pass. **Restore Master** returns to the original recording.

### Rehearse offline

Follow the historical testnet downloads link in the terminal (`#examples`). Choose **Load recordings**, save both masters and pick a brief separately. Open `dist/product/offline/verifier.html` in desktop Chromium. The optional editor is alongside it in `studio-offline.html`. For historical rehearsal use fixtures/trust/policy.json and validators.toml from an authenticated checkout. For client work obtain independent [trust inputs](docs/operations/trust.md) and release hashes before opening anything.

Disconnect. Open the verifier, supply the separate policy, validators and brief, then compare the WAVs. Both settlements pass. Only one campaign matches. Change briefs and export the failed report. Try fixtures/tampered/sample.wav and receipt.wav. Pair stripped.wav with a.stpf to recover evidence. Verify recut.wav with brief A. The pre-signed recut reuses the purchase. Creating a new edition requires the authorized editor key.

## Licensing a new project

In the web studio, open **Projects → New project** to name a campaign and arrange three WAVs. You can save a local draft and use **Preview mix** in Projects before connecting a wallet. At **Contributors**, choose the shared project for this mix or import a team file you verified independently. Keep your original recordings and recovery journal.

The studio is testnet only. Read [checkout setup](specs/verify-music-licenses/quickstart.md#phase-4-licensing-studio), [collector operations](docs/operations/collector.md) and [operator acceptance](docs/acceptance/us2.md) first. Docker or the pinned Go-built exnode is needed for live collection. Default service origin is http://127.0.0.1:8787. Configure a reviewed HTTPS VITE_RECEIPT_ORIGIN for an authorized hosted build. Keep credentials outside the source tree.

In the hosted Studio, connect a Stellar testnet wallet that supports SEP-53 messages, such as Varial. Each musician signs once to join the roster, then signs a quote and a separate final approval. The same wallet receives that musician’s payout. Connecting alone grants no rights. The editor signs the master with their registered wallet. Only the payer signs a payment transaction. Private transfers use the same wallet. First setup asks for two matching signatures to check that the wallet can unlock files again. Later opens require one signature. Only sign unlock requests on the original Studio site. Never share the signature. You need the same wallet and workspace account to reopen your files.

The [wallet checkout on testnet](https://stellar.expert/explorer/testnet/contract/CAOVXXJVZ5LMXMO6S2YRCVTW6FNKNLXHSQ7UVS3LLO5AY5IRHCSTPF7V) is separate from the December 15 demo. See [deployment and compatibility](docs/operations/deployment.md) before switching a workspace. The updated offline verifier checks both generations of WAVs without connecting to a wallet. Keep earlier editor key files for signing new cuts of earlier purchases.

Privately return the three quotes and final consents. Review the exact payer, destinations, prices and fee before approving a purchase. If interrupted, open **Projects → Payment history and recovery** on the web or **Orders** in the standalone studio. Check the original transaction hash. If the order is missing on the web, choose **Recover an order from files** and confirm the original team before importing the journal. Never pay again to recover a receipt.

## Evidence and limits

- [Testnet checkout and WASM](docs/release/deployments.md) and [transaction IDs and fees](docs/release/transactions.md). [Spending decision](docs/release/budget.md) records zero Phase 7 mainnet spend.
- [Privacy](docs/operations/privacy.md). Private WAVs and backups contain plaintext recordings and agreements. Send only to the authorized recipient. Protect the journal and save encrypted keys separately. A listening WAV alone carries no evidence.
- [Build and troubleshooting](specs/verify-music-licenses/quickstart.md). Run `pnpm typecheck` and `pnpm test` after setup. Use `pnpm demo -Check -Port 5307` to check the guided comparison in headless Chromium and verify downloads. If a trust interval is missing or a snapshot has changed, stop and obtain the correct independent inputs.
- [Performance](docs/acceptance/performance.md), [adversarial checks](docs/acceptance/adversarial.md), [trial results](docs/research/results.md), [release criteria](docs/release/criteria.md) and [notices](THIRD_PARTY_NOTICES.md). Hosted validation, participant trials and publication remain open.

Signatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance.
