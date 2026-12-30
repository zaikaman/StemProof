# Campaign smart accounts on Stellar Testnet

Use the [current checkout](../release/deployments.md) for the delegate allowlist. The [browser checks](../../tests/e2e/smart-account.spec.ts) cover enrollment and authorization. The submission payments use operator-controlled or disposable Testnet wallets.

## Verified Testnet transaction

- **Checkout contract (allowlisted):** `CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD`
- **Smart account:** `CASYWBF5PCZOG6IABSOILZEUUASAXCKASEPQEWC66RYKSTG6QOFYBC4W` (WASM `c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475`, deployed ledger `6521030`, tx [`2f1ff51d…`](https://stellar.expert/explorer/testnet/tx/2f1ff51d033081531e30bb0eced17c2e908aa72606d131694f5da6ecd7da1fc3), fee `156,176` stroops)
- **Passkey delegate registration (`add_delegate`):** ledger `6521034`, tx [`4a889c71…`](https://stellar.expert/explorer/testnet/tx/4a889c71e0cf32f3bbce57cb41f6ed79298c2c2fc0b525bfc0494fda26b1a02d), fee `120,407` stroops (`secp256r1` WebAuthn assertion; account cap `5 XLM`, max/order `3 XLM`; delegate cap `4 XLM`, max/order `3 XLM`)
- **Delegated `checkout_v4`:** ledger `6521035`, tx [`62f4a66d…`](https://stellar.expert/explorer/testnet/tx/62f4a66d70add02dd92965a5b71e8da87f43e42d31a4d60fe4bc132e28ffef7d), fee `98,491` stroops (`2.0000000 XLM` transfer; on-chain readback confirms `allowedCheckout: true`, `accountSpent: 2 XLM / 5 XLM`, `delegateSpent: 2 XLM / 4 XLM`, `nonce: 1`; follow-up `2.5 XLM` order rejected in auth simulation with `HostError: Error(Auth, InvalidAction)`)
- **Prior `v4-sa` rehearsal:** ledger `6452728`, tx [`c057b85d…`](https://stellar.expert/explorer/testnet/tx/c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7) on `CDEJU4UD…` (`fixtures/receipts/x402-testnet.json`).

## Account policy and enrollment

- Soroban supplies authorization contexts in preorder. The first delegate context must be an allowlisted `checkout` or `checkout_v4` paid by this account. Every subsequent context must match a payable item, including source account, destination, mux ID, asset and amount. Account and delegate caps apply to the whole order. A root passkey may still authorize a budgeted direct transfer.
- A private offer with a visible price can require human approval. Confidential modes 1 and 2 use zero public price placeholders. The current proof provides no upper bound usable by the account, so smart accounts reject those modes. Classic-wallet private receipts remain supported.
- Deploy from the same secure origin as passkey registration. The constructor accepts `relying_party = (SHA256(hostname), SHA256(origin))`. For manual deployment supply `-Origin` to `scripts/deploy-smart-account.ps1` with the exact scheme, hostname and non-default port, without a path or trailing slash. The browser uses the default RP ID. Changing the origin requires a new account.
- For offline passkey checks, independently enroll `smartAccounts[].rootPasskey` (uncompressed SEC1 hex), `rpIdHash` and `originHash` (lowercase SHA-256 hex). Neither the credential nor receipt supplies these pins. Both verifiers require UP, `webauthn.get`, the exact challenge, RP hash and origin, and low-S P-256 signatures. They accept a flat UTF-8 JSON object up to 1,024 bytes and 16 distinct fields, with unescaped strings or booleans. Escapes, nesting, duplicate fields, trailing data, `crossOrigin: true` and `topOrigin` fail closed. This subset can reject authenticators with unsupported extensions. See [WebAuthn assertion verification](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).
- A certified historical delegate signature alone cannot establish current grant status. Supply the account and delegate snapshot to check its limits at settlement.
