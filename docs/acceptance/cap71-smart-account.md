# Campaign smart accounts on Stellar Testnet

Use the [current checkout](../release/deployments.md) for the delegate allowlist. The [browser checks](../../tests/e2e/smart-account.spec.ts) cover enrollment and authorization. The submission payments use operator-controlled or disposable Testnet wallets.

## Verified Testnet transaction

- **Checkout contract (allowlisted):** `CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD`
- **Smart account:** `CBFMH2VE3HYRRJBFYIMKPIF4MKQPOWP6VYVE2VPYNA55TQYBDSEF7R2J` (WASM `c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475`, deployed ledger `6536667`, tx [`33d2f133…`](https://stellar.expert/explorer/testnet/tx/33d2f133546803b49fe44ce3f12ebf225ccf0ef7023de7c0ccac7d887cd993ed), fee `170,793` stroops)
- **Passkey delegate registration (`add_delegate`):** ledger `6536669`, tx [`a8e986cc…`](https://stellar.expert/explorer/testnet/tx/a8e986cce6c65539f512bf6d4e90669c3a5d01b045bf198e23061fde9611fcb6), fee `130,811` stroops (`secp256r1` WebAuthn assertion; account cap `5 XLM`, max/order `3 XLM`; delegate cap `4 XLM`, max/order `3 XLM`)
- **Delegated `checkout_v4`:** ledger `6536671`, tx [`a9fb0f4a…`](https://stellar.expert/explorer/testnet/tx/a9fb0f4a8cb0b8a7650cd292bf6eba9df0594c52ea0b92df4e91ed7e4b9b5c92), fee `105,695` stroops (`2.0000000 XLM` transfer to `GDGVOJHS…`; on-chain readback confirms `allowedCheckout: true`, `accountSpent: 2 XLM / 5 XLM`, `delegateSpent: 2 XLM / 4 XLM`, next `nonce: 2`; follow-up `2.5 XLM` order rejected in auth simulation with `HostError: Error(Auth, InvalidAction)`)
- **Prior `v4-sa` rehearsal:** ledger `6452728`, tx [`c057b85d…`](https://stellar.expert/explorer/testnet/tx/c057b85d185a064380f1dd2c9d5f1150773912dd9068a20bb91b1c69bcc943e7) on `CDEJU4UD…` (`fixtures/receipts/x402-testnet.json`).

## Account policy and enrollment

- Soroban supplies authorization contexts in preorder. The first delegate context must be an allowlisted `checkout` or `checkout_v4` paid by this account. Every subsequent context must match a payable item, including source account, destination, mux ID, asset and amount. Account and delegate caps apply to the whole order. A root passkey may still authorize a budgeted direct transfer.
- A private offer with a visible price can require human approval. Confidential modes 1 and 2 use zero public price placeholders. The current proof provides no upper bound usable by the account, so smart accounts reject those modes. Classic-wallet private receipts remain supported.
- Deploy from the same secure origin as passkey registration. The constructor accepts `relying_party = (SHA256(hostname), SHA256(origin))`. For manual deployment supply `-Origin` to `scripts/deploy-smart-account.ps1` with the exact scheme, hostname and non-default port, without a path or trailing slash. The browser uses the default RP ID. Changing the origin requires a new account.
- For offline passkey checks, independently enroll `smartAccounts[].rootPasskey` (uncompressed SEC1 hex), `rpIdHash` and `originHash` (lowercase SHA-256 hex). Neither the credential nor receipt supplies these pins. Both verifiers require UP, `webauthn.get`, the exact challenge, RP hash and origin, and low-S P-256 signatures. They accept a flat UTF-8 JSON object up to 1,024 bytes and 16 distinct fields, with unescaped strings or booleans. Escapes, nesting, duplicate fields, trailing data, `crossOrigin: true` and `topOrigin` fail closed. This subset can reject authenticators with unsupported extensions. See [WebAuthn assertion verification](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).
- A certified historical delegate signature alone cannot establish current grant status. Supply the account and delegate snapshot to check its limits at settlement.
