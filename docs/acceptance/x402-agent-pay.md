# Historical Supervisor `x402` / MPP Testnet acceptance

This run predates [checkout-only delegation](cap71-smart-account.md). Use the new executable for new campaign accounts. The historical transaction remains valid evidence for its original deployment.

- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`, Protocol 30)
- The historical run used disposable Friendbot-funded keypairs. Run `pnpm exec vitest run apps/workspace-service/test/agentPay.test.ts` for the current [middleware checks](../../apps/workspace-service/test/agentPay.test.ts).
- **Smart Account WASM Hash**: `9b9857140d51a5dd6b8a9e890bbc7bd50747a07d25da26a0718c82e83854bc3f`
- **Smart Account Contract**: `CCJVMAQHS4NOONPOAIK7H3IMS2L7OIJP5RQT257L7MXBLF3H34IVXOKN`
- **Owner (disposable Friendbot-funded)**: `GALX4T7TRNFUPEVNDBCGZNCKQZWP33XIGMCGKVPCOJ6DXT3D5XS46KJY`
- **Payee (disposable Friendbot-funded)**: `GDFUXEUNJK2KKY3VGOBHC2VCQ3WJGQFIJJBEH77B7PK7PDRSJT3XRZGQ`
- **Delegate Pubkey (hex)**: `b506ee30e6b3493a20554f946e163879de8bf78ba499b46224551ad7040fa4c5`
- **Asset**: Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`)

| Step | Transaction Hash | Ledger | Fee (stroops) | Verified Outcome |
| --- | --- | ---: | ---: | --- |
| Deploy `CampaignSmartAccount` | `624aa21e624774089bf6706b861ffcf0b0e061c1b8c2693de7ae9c04729665d8` | `6450338` | `90741` | `cap: 150000000`, `max_per_order: 100000000` |
| Fund smart account (`15 XLM`) | `e4b98084b61cefe6df19398613b99b095d2840745863c7c02d48a76391405abd` | `6450339` | `120874` | Funded for delegated `x402` spend |
| `add_delegate` (`secp256r1` passkey assertion) | `a526b0555c4cbe989ddbca1e902709837192ba5a130bb1dcee9c5d654f422695` | `6450340` | `84751` | `role: supervisor_agent`, `required_rights_mask: 1`, `require_human_for_private: true` |
| Delegated `x402` payment (`5 XLM`) | `1cd91e4a12bdd41a5ad87870e7925dc15dfc26895c7041922a86059bb0031553` | `6450341` | `38229` | Confirmed on Testnet; `remainingCapUnits: 100000000` |

## `x402` Middleware Verification Summary

- Initial `POST /api/v4/agent-pay/procure` returned **HTTP `402`** with `X-Payment-Protocol: x402-stellar/1`.
- Retry with `X-Payment-Proof` containing live Testnet tx `1cd91e4a...` verified on-chain confirmation via `soroban-testnet.stellar.org` and returned **HTTP `200`** (`state: "approved"`, `remainingCapUnits: "100000000"`).
- Private offer request returned **HTTP `409`** (`HUMAN_APPROVAL_REQUIRED`, zero spend).
- Request after server-side `POST /delegates/:smartAccount/:delegateId/pause` returned **HTTP `409`** (`delegate_paused`, zero spend).

## Bug Caught by Live Rehearsal

- `encodeDelegateGrantScVal` in `packages/stellar/src/smartAccountWallet.ts` encoded `require_human_for_private` before `max_per_order`, violating Soroban `ScMap` ASCII key ordering and causing `HostError: Error(Object, InvalidInput)` on live `add_delegate`. Fixed by sorting keys strictly (`active`, `cap`, `expires_at`, `max_per_order`, `nonce`, `require_human_for_private`, `required_rights_mask`, `role`, `spent`).

## Disclosure

The historical script checked a direct transfer via `getTransaction` and injected a callback for deliverable verification. Current accounts reject that transfer. The [new rehearsal](cap71-smart-account.md) records the delegated `checkout_v4` at ledger 6473284 and its budget readback.

## Browser rehearsal with a real checkout and receipt

On 2026-12-26, Chrome used the Studio Testnet session wallet, a virtual WebAuthn authenticator and a disposable local PostgreSQL schema. The campaign smart account was `CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S`. Both payments called Testnet `checkout_v4` at `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V`. The demo catalog signs grants for project-controlled WAVs with temporary Testnet musician keys.

| Selected stem | Test XLM | Ledger | Testnet transaction |
| --- | ---: | ---: | --- |
| Neon Crossing | 2.5 | 6452644 | `c9a7844f6e9a1f320f88715f02bcb99685c33b60c916c6506639026f197b2221` |
| drums | 2 | 6452728 | `c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7` |

The first run preceded the campaign commitment change. The second run is the regression fixture. Its [public receipt and disposable campaign ID](../../apps/workspace-service/test/x402-testnet.json) support offline replay with `pnpm exec vitest run apps/workspace-service/test/agentPay.test.ts`. The test checks the signed order, certified transaction set, delegated authorization, campaign commitment and stem PCM. It also changes the WAV and campaign separately to check quarantine. This is a single-stem intake check. Exported mixes still need independent brief and manifest review.

To repeat in Studio, start a fresh `pnpm dev` session with Supervisor configured. Connect the Testnet session wallet, create a campaign, open **Passkey account**, deploy it, refresh on-chain and fund it. Add a Supervisor delegate with a 10 XLM cap and 5 XLM per order. In **Marketplace → Supervisor**, request a short mix under 5 XLM. Check the recording and amount on **Procure via x402** before clicking once. Leave the audit log open until the archive checkpoint arrives, then open **Inspect findings**. Both rehearsed orders reached **Approved · Exit 0**. The remaining cap went from 10 to 7.5 to 5.5 XLM. Reducing the session limit to 0.5 XLM and requesting drums again returned HTTP 409 with 5.5 XLM remaining.

## Three-track browser checkout and WAV export

On 2026-12-26 a separate disposable Chrome session paid 6 Testnet XLM from campaign account `CBNEAQYYOOZFUJMTXH7Y2EVI7C2UMONHU5VKRCUKT5GAIPPKPBL3K675` in [one Testnet transaction](https://stellar.expert/explorer/testnet/tx/7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358), ledger 6452995. The signed order paid three demo musicians 2 XLM each. The [public replay fixture](../../apps/workspace-service/test/x402-mix-testnet.json) runs alongside the earlier single-stem order in the agentPay test above.

1. In a fresh development session, fund a Testnet campaign and arm a delegate. The rehearsal used 15 XLM with a 10 XLM per-order limit.
2. Ask Marketplace Supervisor for a 30-second mix with drums, bass and keys up to 10 XLM. Select the three controlled session recordings. Check the amount on **Procure mix via x402**.
3. Library opens immediately. Leave it open while Stellar publishes the checkpoint. The review must verify all three payouts, the campaign commitment and each original WAV before the mix unlocks.
4. Download each original, then choose **Open in Studio** and **Export WAV**. The rehearsal produced six clips and exactly 1,440,000 stereo frames at 48 kHz. The downloaded originals matched the three fixture files. The exported WAV matched a separate render of those originals, SHA-256 `35993cc97d47ad0a118fa2a097b8f444ac30afb59b5f7159d94349e2565ffd43`.
5. Repeat the same selection under the same campaign account. **Save mix to Library · 0 XLM** sent no further procurement request. Reloading Library and reopening in Studio at 390 px produced the same WAV.

The mix arrangement is stored in the purchasing browser. Use **Mix projects → Download project** to move an editable copy. A fresh browser imports it as a draft. The WAV and private project file do not establish payment or campaign compliance. Keep the transaction evidence separately. Restarting the disposable development database clears its order history.
