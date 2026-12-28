# Campaign smart accounts on Stellar Testnet

## Checkout-only delegates, 27 December 2026

The new [account](https://lab.stellar.org/r/testnet/contract/CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD) is `CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD`. Its fetched code matched the optimized 23,320-byte build, SHA-256 `c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475`. It allows the [unified v4 checkout](../../fixtures/trust/v4-deployment.json). The account has no upgrade entry point. Revoke old grants and deploy a fresh account. Studio checks the executable before funding, adding delegates and submitting delegated checkouts. Revocation remains available on older deployments.

One operator used disposable Testnet keys, a software P-256 signer with WebAuthn assertion encoding and an Ed25519 Supervisor delegate. The sponsor also signed the standing grant and received the single payout. This verifies account enforcement. It does not demonstrate a hardware authenticator or an independent sale. An earlier [unused instance](https://stellar.expert/explorer/testnet/tx/aee4e6f5c9da514a5b4317ac1b86479c3d0654c7d2412afce945c707a2698f15) stayed unfunded after a local SDK serialization error.

| Ledger | Confirmed Testnet action |
| --- | --- |
| 6473257 | [Upload executable](https://stellar.expert/explorer/testnet/tx/c79c828bef8c8c369eec079ce168f35f9a38819392cb47d8579d04d119f922e3) |
| 6473281 | [Create account](https://stellar.expert/explorer/testnet/tx/ed3f9d6b0280e5b446fc897757254d86dc258f7d52168fa505b5b195ca808f69) with 15 test XLM cap and 12 per order |
| 6473282 | [Grant Supervisor authority](https://stellar.expert/explorer/testnet/tx/57f4f6c86beec6b50924105d790428797ad3c49407e3ccc262e647083be20637) with rights mask 1 and mandatory human approval for private offers |
| 6473283 | [Fund 1 test XLM](https://stellar.expert/explorer/testnet/tx/927a463d4efef0ec31128ac0e9fb519d9f75649a44b753be54f0d6da654656c9) |
| 6473284 | [Delegated checkout_v4](https://stellar.expert/explorer/testnet/tx/7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03) returned the expected order digest. Budget readback showed 10,000,000 stroops spent. |
| 6473285 | [Revoke delegate](https://stellar.expert/explorer/testnet/tx/9f9b74f12ec0106db0c29f2f4ffd4e35c1831f8d586dd1f7563914e20a647ff4) |

Signed simulations with a different port, an incorrect RP ID hash and a standalone delegate transfer each returned `Auth, InvalidAction`. These refusals have no ledger transaction. Run the tests below to reproduce the rejection cases without a wallet.

## Account policy and enrollment

- Soroban supplies authorization contexts in preorder. The first delegate context must be an allowlisted `checkout` or `checkout_v4` paid by this account. Every subsequent context must match a payable item, including source account, destination, mux ID, asset and amount. Account and delegate caps apply to the whole order. A root passkey may still authorize a budgeted direct transfer.
- A private offer with a visible price can require human approval. Confidential modes 1 and 2 use zero public price placeholders. The current proof provides no upper bound usable by the account, so smart accounts reject those modes. Classic-wallet private receipts remain supported.
- Deploy from the same secure origin as passkey registration. The constructor accepts `relying_party = (SHA256(hostname), SHA256(origin))`. For manual deployment supply `-Origin` to `scripts/deploy-smart-account.ps1` with the exact scheme, hostname and non-default port, without a path or trailing slash. The browser uses the default RP ID. Changing the origin requires a new account.
- For offline passkey checks, independently enroll `smartAccounts[].rootPasskey` (uncompressed SEC1 hex), `rpIdHash` and `originHash` (lowercase SHA-256 hex). Neither the credential nor receipt supplies these pins. Both verifiers require UP, `webauthn.get`, the exact challenge, RP hash and origin, and low-S P-256 signatures. They accept a flat UTF-8 JSON object up to 1,024 bytes and 16 distinct fields, with unescaped strings or booleans. Escapes, nesting, duplicate fields, trailing data, `crossOrigin: true` and `topOrigin` fail closed. This subset can reject authenticators with unsupported extensions. See [WebAuthn assertion verification](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).
- A certified historical delegate signature alone cannot establish current grant status. Supply the account and delegate snapshot to check its limits at settlement.

```powershell
cargo test --offline --locked -p stemproof-smart-account -p stemproof-webauthn
cargo test --offline --locked -p stemproof-verification --test delegation
./scripts/build-contract.ps1 -Check
stellar contract fetch --network testnet --id CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD --out-file target/account-ledger.wasm
Get-FileHash target/account-ledger.wasm, target/smart-account/stemproof_smart_account.wasm
```

## Historical deployments before hardening

These older accounts allowed direct delegate transfers. Their historical transactions do not demonstrate the new checks.

- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`, Protocol 30)
- **Smart Account WASM Hash**: `9b9857140d51a5dd6b8a9e890bbc7bd50747a07d25da26a0718c82e83854bc3f` (`19,179 B` optimized)
- **`v4-sa` Arrangement Checkout WASM Hash** (`--features smart-account-payer`): `26e797af65ec1521cadd3ad3bf980a9053b0d20ce677fd898c00bd3248fe92f2` (`18,705 B` optimized, identical 6-function ABI; leaves pinned `v4-assets-2` `CBEBONK...` untouched)
- **Protocol 30 Credential Mode**: `sorobanCredentialsAddressV2` (`HashIdPreimage::SorobanAuthorizationWithAddress`)

### Historical delegated `checkout_v4` Rehearsal (End-to-End)

- **`v4-sa` Checkout Contract**: `CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V`
- **Smart Account Contract**: `CDDNLISPQIJVSTUEJBU7L7XAY5KBVWFS7UXO3GHHAOWI6MFASV6C2EIU`
- **Sponsor Account (disposable Friendbot-funded)**: `GC3EHIIVX5GGPXXJB6TPSY537KPNF36DBZBIOZ7EQJ4SLKAMNMCEJFLW`
- **Musician Standing Grant Signer**: `GDIMYV7DZJT562ZM5ZJEVRQ7QJV2HMZNQSE4ZJH4SMTD4OVVGEXNFPIM`
- **Delegate Pubkey (hex)**: `5315b3943356054980ceb441dca02ae79bb85ca567c0ae32c7fc59b93e8852e6`
- **Order ID**: `530da80aeb09c8ff76170bb8643494383c57202e3b9db4dee56b49decf143570`
- **Settled Digest**: `a18d442b052dde579686c6bf8e0594b5430e1fbe8298f7f5bafbc8855ac56d92`

| Step | Transaction Hash | Ledger | Fee (stroops) | Verified Outcome |
| --- | --- | ---: | ---: | --- |
| Upload `v4-sa` checkout WASM | `35592de5e0bfb2dc49f78ae0af770cc19c9ada6279b5e1fd49bdbd7993ca0b5c` | Testnet | CLI upload | Installed WASM `26e797af...` |
| Deploy `v4-sa` checkout | `95518a800a8425dcd6c8642812bd1a6e29eb506add32ae55628d6e3d4bcca489` | Testnet | CLI deploy | `CDEJU4UD...` |
| Deploy `CampaignSmartAccount` | `489baff0540bb1a0afc4cd5ed4ef5da9a833bad22f388fa040626b022248d6ac` | Testnet | CLI deploy | `cap: 150000000`, `max_per_order: 120000000`, allows `CDEJU4UD...` |
| Fund smart account (`20 XLM` native SAC) | `46b70139901db760258fa479380b3a1dd3b51b0dca1db9707604c973ca41e115` | `6448915` | `119974` | Funded for delegated `checkout_v4` |
| `add_delegate` (real `secp256r1` passkey assertion) | `8736b03faf89cedce40e19371dc2a4b0fd90a270485b1090d17ae751f00b9051` | `6448916` | `83850` | `required_rights_mask: 1`, `require_human_for_private: true` |
| Delegated **`checkout_v4`** (`10 XLM` standing grant) | `c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c` | `6448917` | `63616` (max `74993`) | `settled` marker `a18d442b...` at ledger `6448917`; `get_budget`: `spent: 100000000 / 150000000` |
| Over-cap `8 XLM` `checkout_v4` simulation | Simulation only | `6448917+` | N/A | Rejected: `HostError: Error(Auth, InvalidAction)` |
| `revoke_delegate` (real `secp256r1` passkey assertion) | `81754284f09d5872eb80fe572fdb6180ec81922c4772413625042027436169c` | `6448919` | `32761` | `active: false` |
| Post-revoke `1 XLM` `checkout_v4` simulation | Simulation only | `6448919+` | N/A | Rejected: `HostError: Error(Auth, InvalidAction)` |

### Prior delegated Native SAC Transfer Rehearsal

- **Smart Account Contract**: `CAPWX3EROJACPRLDOL33W3LGG6W73QF5EOAHWHRJHJ6YQGLKGVPQK5T6`
- `add_delegate`: `94a6d13c67f867e0c31dd0c5300dbb496bde8fe48bbac6b7520b1c1876361eb4` (ledger `6448643`, fee `83850`)
- Delegated `10 XLM` transfer: `39c35a1165869ba05781ddd6a08a4f857305a440395d6d13d5da38fb6adf449c` (ledger `6448644`, fee `37264`)
- `revoke_delegate`: `087956aff6acabe71aa0fe13324418c63442f95e25349f4d50031f530cf18e79` (ledger `6448646`, fee `32761`)
