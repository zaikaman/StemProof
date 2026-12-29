# Supervisor x402 payment checks

Use [the browser rehearsal](../../tests/e2e/supervisor-x402.spec.ts) and [account policy](cap71-smart-account.md) to verify delegated procurement separately from the four [submission purchases](../release/transactions.md).

## Expected responses

- A procurement request without payment receives HTTP 402 and `X-Payment-Protocol: x402-stellar/1`.
- Retry with the confirmed payment in `X-Payment-Proof`. Check that the remaining cap changes by the authorized amount only once.
- A private offer requiring approval returns HTTP 409 and `HUMAN_APPROVAL_REQUIRED`. A paused delegate receives HTTP 409 and `delegate_paused`. Neither condition authorizes spending.

## Encoding regression

`encodeDelegateGrantScVal` in `packages/stellar/src/smartAccountWallet.ts` encoded `require_human_for_private` before `max_per_order`, violating Soroban `ScMap` ASCII key ordering and causing `HostError: Error(Object, InvalidInput)` on live `add_delegate`. Fixed by sorting keys strictly (`active`, `cap`, `expires_at`, `max_per_order`, `nonce`, `require_human_for_private`, `required_rights_mask`, `role`, `spent`).
