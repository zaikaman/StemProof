# Private recording permissions

> Historical two-wallet rehearsal from 21 December 2026. Current signing and trust behavior is documented in [wallet signing](../operations/signing.md) and [trust boundaries](../operations/full-orbit-trust.md).

## Two-wallet rehearsal

Use two browser profiles with distinct project-controlled wallets. Run the local workspace as described in the [README](../../README.md). The seeded demo recordings have no responding musician. Publish a new recording with the musician's own payout wallet.

1. Publish at 3.5 XLM with Recut off. With the buyer wallet, add the preview to a project. Open **Review licenses**, enter the client and campaign or import the independent brief. A selected clip also has a **Request permission** action.
2. Open **Request permission** under the recording. Select **Recut shorter editions**, enter 6 XLM and check the proposed agreement and UTC window. Send the request. Keep the project and its campaign IDs.
3. In the musician dashboard open **Open private requests** and authorize the wallet challenge. Compare the buyer, recipient, campaign and proposed edits. Decline, sign unchanged, or edit the price, rights, agreement or dates and sign a counteroffer.
4. Return to the buyer's review and choose **Check replies**. Inspect the signed terms and accept the counteroffer. A 7 XLM counteroffer replaces the 3.5 XLM public payout for that recording once, even across repeated clips. Switching campaign restores the public terms. Reopening the same scope allows the buyer to retrieve the offer again.
5. Confirm the revised total before signing the Stellar Testnet checkout. Wait for the archive checkpoint and resume delivery from the saved order. Export the WAV, private backup, brief, trust policy and validators. Check the intended brief independently of the seller before relying on a pass.

## Repeatable checks

Run from the repository root after installing the pinned toolchain and dependencies.

```powershell
pnpm build
pnpm exec vitest run tests/service/permissions.test.ts
cargo test --offline --locked -p stemproof-arrangement-checkout --features private-offers
node apps/workspace-service/test/permissions.live.mjs
```

The browser test needs a local PostgreSQL 17+ installation with server binaries and shared files, or Docker. Set `PG_BIN_DIR` to the installation's bin directory if needed. It creates a disposable database and two isolated browser profiles, blocks external browser requests and writes screenshots under `.local/ui-review`. It does not broadcast a payment.

The compiled-contract test uses the browser signing bindings, a fresh SDK key and the deployed build in the local Soroban test host. The host supplies authorization and a test asset. It checks exact balances, the returned order digest and duplicate rejection. The native contract tests reject a different payer, terms digest or price before a transfer. The service test covers nonce replay, unauthorized readers and responders, duplicate requests, tampering, terminal decisions and catalog isolation.

## Enforcement and trust

- A one-use wallet challenge commits to the action and SHA-256 of its exact JSON payload. PostgreSQL restricts pending duplicates by recording, buyer, campaign and recipient. A conditional update allows one final musician response. Counteroffers are signed offers. Applying one is a local selection and the buyer's checkout authorizes payment.
- The workspace stores the label, campaign and recipient IDs, arrangement commitment, buyer wallet, proposed terms and signed response in readable form. The service operator can read them. The public catalog excludes them. A trusted client must show the terms before signing. Wallet ownership does not prove recording ownership.
- In v3, bit 1024 in the allowed mask identifies private signatures. It cannot appear in granted rights. The musician must control the payee account. The SEP-53 action is `sign permission` over the lowercase hex digest of the domain-separated v3 private grant. This commits to the recording grant, payer account bytes and exact salted terms digest. Those commitments cover network, checkout, asset, price, rights, window, campaign, recipient, editor, agreement and any locked arrangement. The contract checks the commitment. Offline verification checks its preimage and independent brief.
- The signing scope excludes the order ID and slot. A buyer may combine offers or pay again for the same licensed scope within the window. Each payment requires buyer authorization. Order replay protection still applies. No recut permission locks the arrangement. Any other locked recording also prevents a recut of the whole mix.
- A signed offer is valid until its exclusive end. The catalog requires an active source at checkout. Unlisting cannot revoke an already signed authorization on chain. Original access still requires a confirmed sale for the paying account.

## Enrolled Testnet checkout

The [deployment record](../../fixtures/trust/private-deployment.json) pins the December 21 contract at ledger 6360655. The build checks the optimized private-offers WASM and its interface. Studio, the catalog and the collector use the new profile for new orders. Historical receipts keep their own policy, original contract and signed grants.

On December 21, two project-controlled browser profiles negotiated a 7 XLM counteroffer for recuts on Golden Chords. The producer paid once for three recordings. The [transaction and payouts](../release/transactions.md) settled at ledger 6360708. The disposable server initially rejected receipt registration because its configured origin omitted the browser port. After correcting that origin, the rehearsal restored the saved order, mapped the original signed grants to the new disposable database and registered the same transaction again. The collector retrieved archive evidence and Studio unlocked the originals and exported the verified delivery. No second payment was submitted.

The CLI and WebAssembly reports agreed on the accepted delivery, changed campaign, changed recipient and exclusive end time. Transfers remained valid in all four reports. Disconnected Chromium accepted the delivery and rejected the changed campaign while displaying all three payouts.

## Repeating the paid rehearsal

Build first and install the receipt collector prerequisites from the README. Use a local PostgreSQL 17 server installation or Docker. The live command funds disposable Testnet wallets and **spends 11 Testnet XLM plus fees**. Run it once on a fresh local rehearsal directory.

```powershell
node apps/workspace-service/test/permissions.live.mjs --pay-testnet
```

If delivery is interrupted after payment, use `node apps/workspace-service/test/permissions.live.mjs --resume` while RPC evidence and the signed listing are available. This command requires the original local browser profile and port. It never clicks the payment button. Keep the local rehearsal directory private because it includes wallet state and client data.

After delivery, run `node scripts/fixtures/replay-private.mjs` to check the local evidence offline with the CLI, WebAssembly and Chromium. It uses the files under `.local/testnet-p30-20261221-v3-2/permission`. For a clean clone without private data, use `pnpm demo -Check` for the historical offline demo.
