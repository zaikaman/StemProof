# Supervisor x402 payment checks

Use [the browser rehearsal](../../tests/e2e/supervisor-x402.spec.ts) and [account policy](cap71-smart-account.md) to verify delegated procurement separately from the four [submission purchases](../release/transactions.md).

## Expected responses

- A procurement request without payment receives HTTP 402 and `X-Payment-Protocol: x402-stellar/1`.
- Retry with the confirmed payment in `X-Payment-Proof`. Check that the remaining cap changes by the authorized amount only once.
- A private offer requiring approval returns HTTP 409 and `HUMAN_APPROVAL_REQUIRED`. A paused delegate receives HTTP 409 and `delegate_paused`. Neither condition authorizes spending.

## Verified Testnet check (`CC4NM2E7…`, 2027-01-01)

Ran a disposable `supervisor_agent` smart-account flow against `CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD` (`testnet-p30-20261231-plonk`, `smart-account` WASM `c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475`) using `agentPayRoutes` in disposable PGlite with live Soroban RPC counters and `verifyOnChainDelegatedSettlement`:

- **Smart account:** `CBCP2A6XDZP6WMNN2K6Y62EBX5AHVCJNXFB47HIKVV23DQHCWDG57E7C` (owner `GAPNEA3A…`, account cap `5 XLM`, max/order `3 XLM`, delegate cap `4 XLM`, max/order `3 XLM`).
- **Deploy:** ledger `6556759`, fee `193,352` stroops, tx [`75cc66e3…`](https://stellar.expert/explorer/testnet/tx/75cc66e313294028d3453441c02aec58917133913e6ad1ae11428dcacbdbe255).
- **Passkey `add_delegate`:** ledger `6556761`, fee `148,156` stroops, tx [`6d787f04…`](https://stellar.expert/explorer/testnet/tx/6d787f04d9ebc0213920950f651a918374c55fc867fd6d97c6e9d74eda2ce1f1) (`secp256r1` low-S assertion, `humanApprovalRequiredForPrivate: true`).
- **Fund `5 XLM`:** ledger `6556762`, fee `231,856` stroops, tx [`5eed0915…`](https://stellar.expert/explorer/testnet/tx/5eed091584e5894c7b3e05264f131c10fc7af5b9724307fc99335b3c71e1ee68).
- **Delegated `checkout_v4` (`2 XLM` to `GBLGMCTC…`):** ledger `6556764`, fee `117,805` stroops, tx [`39e7452f…`](https://stellar.expert/explorer/testnet/tx/39e7452fe1eea517f0ccc8d84c5a6022c522c624cfab4fc7c9104bb682768895) (order digest `b2190b27abc3220ba25e1f4dbf63ea7a678150ff3a1263e034667729b2a5bcf6`).
- **On-chain readback:** `accountSpent: 20,000,000` / `50,000,000` (`2 / 5 XLM`), `delegateSpent: 20,000,000` / `40,000,000` (`2 / 4 XLM`), `delegateNonce: 1`.
- **Protocol responses (replayed post-settlement against live RPC counters):** unpaid request returned `402` with `X-Payment-Protocol: x402-stellar/1`; base64 `X-Payment-Proof` returned `200` (`approved`), repeat returned `200` (`idempotentReplay: true`); `privateOffer: true` returned `409 HUMAN_APPROVAL_REQUIRED` (`reason: private_offer`, `zeroSpend: true`); paused delegate returned `409 HUMAN_APPROVAL_REQUIRED` (`reason: delegate_paused`, `zeroSpend: true`).
- **Scope note:** the replay used a stubbed deliverable hook (WAV/receipt intake gating was not exercised in that live script; it remains covered by [the browser rehearsal](../../tests/e2e/supervisor-x402.spec.ts), `apps/workspace-service/test/agentPay.test.ts` and the historical `v4-sa` `fixtures/receipts/x402-testnet.json` replay on `CDEJU4UD…`).

## Encoding regression

`encodeDelegateGrantScVal` in `packages/stellar/src/smartAccountWallet.ts` encoded `require_human_for_private` before `max_per_order`, violating Soroban `ScMap` ASCII key ordering and causing `HostError: Error(Object, InvalidInput)` on live `add_delegate`. Fixed by sorting keys strictly (`active`, `cap`, `expires_at`, `max_per_order`, `nonce`, `require_human_for_private`, `required_rights_mask`, `role`, `spent`).
