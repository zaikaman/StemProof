# CAP-0071 Campaign Passkey Smart Accounts Live Testnet Acceptance

- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`, Protocol 30)
- **Smart Account WASM Hash**: `9b9857140d51a5dd6b8a9e890bbc7bd50747a07d25da26a0718c82e83854bc3f` (`19,179 B` optimized)
- **`v4-sa` Arrangement Checkout WASM Hash** (`--features smart-account-payer`): `26e797af65ec1521cadd3ad3bf980a9053b0d20ce677fd898c00bd3248fe92f2` (`18,705 B` optimized, identical 6-function ABI; leaves pinned `v4-assets-2` `CBEBONK...` untouched)
- **Protocol 30 Credential Mode**: `sorobanCredentialsAddressV2` (`HashIdPreimage::SorobanAuthorizationWithAddress`)

## Live Delegated `checkout_v4` Rehearsal (End-to-End)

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
| Delegated **`checkout_v4`** (`10 XLM` standing grant) | `c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c` | `6448917` | `74993` | `settled` marker `a18d442b...` at ledger `6448917`; `get_budget`: `spent: 100000000 / 150000000` |
| Over-cap `8 XLM` `checkout_v4` simulation | Simulation only | `6448917+` | N/A | Rejected: `HostError: Error(Auth, InvalidAction)` |
| `revoke_delegate` (real `secp256r1` passkey assertion) | `81754284f09d5872eb80fe572fdb6180ec81922c4772413625042027436169c` | `6448919` | `32761` | `active: false` |
| Post-revoke `1 XLM` `checkout_v4` simulation | Simulation only | `6448919+` | N/A | Rejected: `HostError: Error(Auth, InvalidAction)` |

## Prior Delegated Native SAC Transfer Rehearsal

- **Smart Account Contract**: `CAPWX3EROJACPRLDOL33W3LGG6W73QF5EOAHWHRJHJ6YQGLKGVPQK5T6`
- `add_delegate`: `94a6d13c67f867e0c31dd0c5300dbb496bde8fe48bbac6b7520b1c1876361eb4` (ledger `6448643`, fee `83850`)
- Delegated `10 XLM` transfer: `39c35a1165869ba05781ddd6a08a4f857305a440395d6d13d5da38fb6adf449c` (ledger `6448644`, fee `37264`)
- `revoke_delegate`: `087956aff6acabe71aa0fe13324418c63442f95e25349f4d50031f530cf18e79` (ledger `6448646`, fee `32761`)

## Offline & Browser Verification Hardening

- `crates/verification/src/delegation.rs` verifies both `SorobanCredentials::Address` and Protocol 30 `SorobanCredentials::AddressV2`, verifies Ed25519 delegates and canonical low-S `secp256r1` passkeys (failing closed with `UNKNOWN_SIGNER` if unpinned in `policy.smart_accounts`).
- `crates/verification/src/envelope.rs` and `transfers.rs` accept sponsored `checkout_v4` transactions paid by a `CampaignSmartAccount` (`C`-address) alongside classic Ed25519 `G`-account envelopes.
- `crates/verification/src/settlement.rs` looks up pinned `SmartAccountPin` / `DelegatePin` from `policy.smart_accounts` and passes them directly to `delegation::verify_auth_entry`.
- `packages/stellar/src/smartAccountTx.ts` implements browser-side `submitDeploySmartAccount` (`createCustomContract` referencing uploaded WASM hash `9b985714...`), `submitAddDelegate`, and `submitRevokeDelegate` with WebAuthn `navigator.credentials.get` and `AddressV2` payload signing, wired into `CampaignSmartAccount.tsx`.

## Automated Checks Verified

- `cargo test --offline -p stemproof-smart-account` (`4/4` passed)
- `cargo test --offline -p stemproof-arrangement-checkout --features smart-account-payer --lib` (`26/26` passed)
- `cargo test --offline -p stemproof-verification` (all 17 test binaries passed, including `delegation` `3/3`)
- `cargo clippy --offline -p stemproof-smart-account -p stemproof-verification -p stemproof-cli --all-targets -- -D warnings` (clean)
- `pnpm exec vitest run packages/stellar/src/smartAccountTx.test.ts apps/studio/src/orders/db.test.ts apps/workspace-service/src/smartAccounts.test.ts` (`3/3` passed)
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm exec playwright test tests/e2e/smart-account.spec.ts`
