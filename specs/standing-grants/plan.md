# StemProof v2 Implementation Plan: On-Chain Standing Grants & Self-Serve Stem Licensing

**Branch:** `main`
**Target Network:** Stellar Testnet (Protocol 30)
**Target Status:** Complete hand-off engineering plan for Path 2 revamp

## 1. Goal & Locked Product Decisions

StemProof currently forces a single user or judge through a 5-person, 2-round encrypted negotiation loop (Client, Producer, 3 Musicians; ~90 clicks, 10 page reloads, 13 PGP fingerprint confirmation modals, and multi-minute setup/archive waits). That workflow obscures StemProof's core technical value: binding exact audio stems, edit permissions, private client cagn terms, and an atomic 3-way Stellar payout into an offline-verifiable WAV.

This specification defines **StemProof v2**, a complete architectural revamp into a 1-account **Self-Serve Stem Licensing Platform** powered by **on-chain Soroban v2 Standing Grants**:

1. **Pure v2 Protocol & Fresh Testnet Demo Fixtures:** Deploy the new v2 Standing Grants `Checkout` contract to Stellar Testnet (using free Friendbot XLM) and regenerate all bundled Interactive Demo fixtures (`fixtures/masters/{a,b,recut,stripped}.wav`, `fixtures/masters/a.stpf`, `fixtures/receipts/{a,b}/proof.json`, `fixtures/trust/policy.json`, `fixtures/tampered/*`, `fixtures/index.json`) from genuine v2 Testnet transactions. Zero legacy v1 manifest or contract compatibility baggage.
2. **External Stellar Wallets Only (No Browser-Local Session Wallet):** Use external Stellar wallets exclusively via the existing `@creit.tech/stellar-wallets-kit` integration in `packages/stellar/src/wallet.ts` (Freighter/Varial, xBull, LOBSTR, Hana, Albedo), paired with a simple "Fund Testnet account via Friendbot" helper button using `fundTestnetAccount()` when a connected Testnet wallet has zero XLM. Do not build a browser-local session wallet or local key generator/store.
3. **Client-Side Audio Normalization on Publish Stem:** Automatically normalize any browser-decodable `.wav` uploaded on `#publish` (e.g., 44.1 kHz stereo, trimmed to 30 seconds if longer) into canonical 48 kHz 16-bit mono PCM via the Web Audio API before hashing and signing, while passing already-canonical 48 kHz 16-bit mono PCM WAVs through bit-for-bit untouched.
4. **Wallet-Bound Offline Recognition & Retiring `apps/signing-service`:** Update policy schema to `stemproof/policy/2`, anchoring the trusted network, epoch, v2 contract ID, deployment WASM hash, ledger bounds, and Stellar validator quorum (with optional `signers` display-label hints). Offline `Recognition` passes directly for wallet-bound musicians (`item.musician == item.payee`) and producer-signed editions (`edition.editor == purchase.payer`), eliminating any central enrollment approval step and allowing complete removal of `apps/signing-service/`.
5. **Complete Removal of the 5-Person Manual Flow & Legacy Playground:** Delete all 5-role Playground switching, PGP transfer vaults/inboxes, invitations, 2-round quote/offer/consent negotiation, manual trust-authority enrollment UI/routes, and obsolete tests.
6. **Non-Negotiable Repository Rules:**
   - Work strictly on `main` (never create or switch branches).
   - Zero mocks, stubs, fake proofs, or hardcoded transaction data; everything must be real and production-ready.
   - Zero emojis anywhere (code, comments, UI copy, markdown, logs).
   - **Production DB Safety:** Never drop, truncate, or delete any existing tables or rows in the production PostgreSQL database configured in `.env`, and never delete existing R2 objects. Backend schema changes must use strictly additive `CREATE TABLE IF NOT EXISTS` statements only.
   - Follow the `impeccable` skill (`d:\RealStemProof\.agents\skills\impeccable\SKILL.md`) for UI design and visual QA so new views match the existing StemProof visual tokens and editorial craft.
   - Pass every CI gate (`pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm demo -Check -Port 5307`) before finishing. Do not commit unless explicitly asked.

---

## 2. Target Architecture & User Flows

```mermaid
flowchart LR
    subgraph Supply["1. Publish Stem (#publish, Musician, 1 External Wallet, Once)"]
        M1["Upload WAV (auto-normalized to 48kHz 16-bit mono PCM <= 30s)"]
        M2["Set slot, title, artist, min XLM price, allowed edit flags, window, agreement"]
        M3["Sign StandingGrant once via SEP-53 (StemProof: publish stem)"]
        M1 --> M2 --> M3
    end

    subgraph Backend["Catalog & Receipt Service (Heroku + Postgres + R2)"]
        DB[("Postgres: catalog_stems & license_orders (additive only)")]
        R2[("R2: catalog/<uuid>.wav")]
        COL["Receipt Collector (/v1/receipts/* via exnode)"]
    end

    subgraph Studio["2. Licensing Studio (#studio, Producer, 1 External Wallet)"]
        S1["Pick 3 Stems (Drums / Bass / Keys) & Mix Live"]
        S2["Enter Client Campaign Brief"]
        S3["1-Click Atomic Soroban Checkout (pays 3 musicians)"]
        S4["Stage A (~5s): Live RPC Settlement & Deltas | Stage B: Background 64-Ledger Archive Seal -> Sign WAV"]
        S1 --> S2 --> S3 --> S4
    end

    subgraph Chain["Stellar Testnet (Soroban v2 Checkout)"]
        SC["Verify 3 StandingGrant signatures + price >= min_price + flags subset + active window -> 3 Atomic SAC Transfers"]
    end

    subgraph Client["3. Offline Verifier (#verify & #listen, Client / Agency, 0 Accounts)"]
        V1["Drop WAV (+ optional .stpf) + independent brief.json + trust inputs"]
        V2["6 Fail-Closed Checks Offline -> Pass / Fail / Unknown + PDF / JSON"]
        V1 --> V2
    end

    M3 -->|"POST /api/v2/stems"| DB
    M3 --> R2
    DB --> S1
    R2 --> S1
    S3 --> SC
    SC -->|"tx_hash"| S4
    SC -->|"64-ledger checkpoint"| COL
    COL -->|"archive proof bundle"| S4
    S4 -->|"Licensed WAV + brief.json"| V1
```

### Summary of the 3 Product Surfaces

1. **Publish a Stem (`#publish` — Musician, 1 External Wallet, Once):**
   - Connects an external Stellar wallet (with a Friendbot fund helper if unfunded on Testnet).
   - Accepts any `.wav` (auto-converting non-canonical sample rates/stereo into canonical 48 kHz 16-bit mono PCM <= 30s).
   - Configures slot (`Drums`, `Bass`, `Keys`), title, artist name, minimum price in XLM, allowed edit permission flags, validity window, and license agreement text.
   - Signs a single `StandingGrant` message via SEP-53 and publishes to `POST /api/v2/stems`.
2. **Licensing Studio (`#studio` — Producer, 1 External Wallet):**
   - Pre-loads 3 default catalog stems (`Drums`, `Bass`, `Keys`) so audio playback and waveform mixing work immediately on page load.
   - Enforces each stem's signed `allowed_flags` in real time on the waveform mixer (e.g., selecting the seeded gain-locked Bass stem and moving its gain slider immediately shows the exact signed rule blocking checkout).
   - Pre-fills an editable Campaign Brief (`Client: Northstar`, `Campaign: Northstar Spring`, 1-year window) and displays the exact 3-musician XLM split.
   - Executes 1 atomic Soroban `checkout` transaction from the Producer's external wallet.
   - Separates post-checkout feedback into **Stage A (~5s):** immediate live ledger confirmation, Stellar Expert link, and live RPC before/after balance deltas for all 3 musicians; and **Stage B (non-blocking background):** 64-ledger archive checkpoint countdown via `/v1/receipts/*`, culminating in 1-click `Edition` signing (`StemProof: sign edition`) and download of the Licensed WAV, `brief.json`, Review Kit, or a 6s Recut.
3. **Offline Verifier (`#verify` & `#listen` — Client / Agency, 0 Accounts):**
   - Preserves the 60s Offline A/B Comparison (`#listen`) and standalone air-gapped verifier (`#verify`, `dist/product/offline/verifier.html`, `dist/stemproof.exe`).
   - Verifies `Structure`, `Audio`, `Recognition`, `Settlement`, `Signatures`, and `Scope` completely offline against `brief.json`, `policy.json` (`stemproof/policy/2`), and `validators.toml`.

---

## 3. Cryptographic Specification (Byte-Exact v2 Protocol)

All digest functions use domain prefix `StemProof/v2/` followed by the label name and a single `0x00` byte, then raw concatenated big-endian fields with no JSON dependency:

`H_v2(label, fields...) = SHA-256("StemProof/v2/" || label || 0x00 || fields...)`

All fixed digests and Ed25519 public keys are raw 32 bytes; all Stellar G/C addresses in preimages are decoded to their raw 32-byte Ed25519 public key or contract hash payload; all integers are unsigned big-endian.

### Exact Hash Preimages

1. **`agreement_digest`** (32 bytes):
   - `SHA-256(utf8_agreement_bytes)`
   - Valid UTF-8 agreement text: `1..=16,384` bytes, no NUL or control characters other than `\t`, `\n`, `\r`.
2. **`standing_grant`** (32 bytes):
   - `H_v2("standing_grant", network_id[32], checkout[32], native_sac[32], slot:u8, musician[32], account(payee)[32], source[32], min_price:u64_be, allowed_flags:u16_be, use_code:u8, valid_from:u64_be, valid_until:u64_be, agreement_digest[32])`
3. **SEP-53 Wallet Wrapper for Standing Grant** (verified when `account(payee) == musician`):
   - `SHA-256("Stellar Signed Message:\nStemProof: publish stem\n" || hex_lower(standing_grant_digest))`
   - Note: Raw Ed25519 over `standing_grant_digest` may also be accepted when `musician != account(payee)` (e.g., CLI/headless fixtures), and SEP-53 is always accepted when `account(payee) == musician`.
4. **`terms`** (32 bytes):
   - `H_v2("terms", salt[32], campaign_id[32], recipient_id[32], editor[32], use_code:u8, valid_from:u64_be, valid_until:u64_be, flags:u16_be, has_initial_recipe:u8, initial_recipe_bytes[0 or 57], agreement_len:u32_be, agreement_utf8)`
5. **`item`** (32 bytes):
   - `H_v2("item", slot:u8, standing_grant_digest[32], terms[32], price:u64_be, granted_flags:u16_be)`
6. **`order`** (32 bytes):
   - `H_v2("order", network_id[32], checkout[32], native_sac[32], account(payer)[32], order_id[32], item_digest[0], item_digest[1], item_digest[2])`
7. **`edition`** (32 bytes):
   - `H_v2("edition", order_digest[32], transaction_hash[32], editor[32], recipe[57], master_digest[32])`
8. **SEP-53 Wallet Wrapper for Edition** (verified when Producer signs with external wallet):
   - `SHA-256("Stellar Signed Message:\nStemProof: sign edition\n" || hex_lower(edition_digest))`

### Permission Flags & Initial Arrangement Lock Rule

- **Permission bitmask (`u16`, valid range `0..=255`):**
  - Bit `0` (`1`): Finished listening distribution
  - Bit `1` (`2`): Recipient source handoff
  - Bit `2` (`4`): Trim
  - Bit `3` (`8`): Entrance offset
  - Bit `4` (`16`): Volume gain
  - Bit `5` (`32`): Mute
  - Bit `6` (`64`): Shorter recuts allowed
  - Bit `7` (`128`): Human review required
- **Subset enforcement:** `(granted_flags & !allowed_flags) == 0` must hold on-chain and offline; `terms[i].flags == item.granted_flags`.
- **Initial arrangement lock rule:** If any of the 3 items has bit `64` (`recut`) cleared in `granted_flags`, all 3 `private_terms` must commit the exact same kind-0 57-byte `initial_recipe`; if all 3 allow recut, all 3 `initial_recipe` must be `null`.
- **Time bounds rule:** `item.valid_from < item.valid_until`, `private_terms[i].valid_from >= item.valid_from`, `private_terms[i].valid_until <= item.valid_until`, and `item.valid_from <= ledger_timestamp < item.valid_until`.

---

## 4. Proposed Changes by Layer (Ordered Dependencies-First)

### Phase 1: Soroban v2 Smart Contract (`contracts/checkout`)

#### [MODIFY] `contracts/checkout/src/types.rs`
Replace v1 `Item` with `StandingItem` and update `Error` codes:

```rust
use soroban_sdk::{Address, BytesN, contracterror, contracttype};

#[contracttype]
#[derive(Clone)]
pub struct StandingItem {
    pub slot: u32,
    pub musician: BytesN<32>,
    pub payee: Address,
    pub source: BytesN<32>,
    pub min_price: u64,
    pub allowed_flags: u32,
    pub use_code: u32,
    pub valid_from: u64,
    pub valid_until: u64,
    pub agreement_digest: BytesN<32>,
    pub grant_signature: BytesN<64>,
    pub price: u64,
    pub granted_flags: u32,
    pub terms: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Marker {
    pub digest: BytesN<32>,
    pub ledger: u32,
}

#[contracttype]
pub enum Key {
    Native,
    Order(Address, BytesN<32>),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidItems = 2,
    Expired = 3,
    InvalidGrant = 4,
    AlreadySettled = 5,
    OrderConflict = 6,
    TransferFailed = 7,
    PriceTooLow = 8,
    PermissionExceeded = 9,
    NotYetValid = 10,
}
```

#### [MODIFY] `contracts/checkout/src/hash.rs`
Implement byte-exact v2 preimages matching Section 3:
- `standing_grant(e: &Env, asset: &Address, x: &StandingItem) -> Result<BytesN<32>, Error>`
- `wallet_grant(e: &Env, digest: &BytesN<32>) -> Bytes` (SEP-53 `"Stellar Signed Message:\nStemProof: publish stem\n" || hex_lower(digest)`)
- `item(e: &Env, grant_digest: &BytesN<32>, x: &StandingItem) -> BytesN<32>`
- `order(e: &Env, asset: &Address, payer: &Address, id: &BytesN<32>, items: &Vec<StandingItem>) -> Result<BytesN<32>, Error>`

#### [MODIFY] `contracts/checkout/src/validate.rs`
- `items(e: &Env, payer: &Address, items: &Vec<StandingItem>) -> Result<(), Error>`:
  - Validate `account(payer)?`, `items.len() == 3`.
  - For each `(i, x)`:
    - Validate `account(&x.payee)?`.
    - Reject if `x.slot != i as u32`, `x.min_price == 0`, `x.payee == *payer`, `x.allowed_flags > 255`, `x.granted_flags > 255`, `x.use_code != 1`, `x.valid_from >= x.valid_until`, or any prior item shares `source`, `payee`, or `musician` (`Error::InvalidItems`).
    - If `x.price < x.min_price`, return `Err(Error::PriceTooLow)`.
    - If `(x.granted_flags & !x.allowed_flags) != 0`, return `Err(Error::PermissionExceeded)`.
    - Let `now = e.ledger().timestamp()`. If `now < x.valid_from`, return `Err(Error::NotYetValid)`. If `now >= x.valid_until`, return `Err(Error::Expired)`.
    - Checked `total = total.checked_add(x.price).ok_or(Error::InvalidItems)?`.
- `grants(e: &Env, asset: &Address, items: &Vec<StandingItem>) -> Result<(), Error>`:
  - For each `x`: compute `grant = hash::standing_grant(e, asset, &x)?`.
  - If `hash::account(&x.payee)? == x.musician`, verify against `hash::wallet_grant(e, &grant)` via `e.crypto().ed25519_verify(&x.musician, &message, &x.grant_signature)`. Otherwise verify raw `grant.as_bytes()`. (Note: `ed25519_verify` traps on invalid signature in Soroban host, matching v1 behavior.)

#### [MODIFY] `contracts/checkout/src/lib.rs` & `contracts/checkout/src/settle.rs`
- Update `checkout(e: Env, payer: Address, order_id: BytesN<32>, items: Vec<StandingItem>) -> Result<BytesN<32>, Error>`:
  1. `payer.require_auth();`
  2. Read `asset` from instance storage.
  3. `validate::items(&e, &payer, &items)?;`
  4. `validate::grants(&e, &asset, &items)?;`
  5. `let digest = hash::order(&e, &asset, &payer, &order_id, &items)?;`
  6. `settle::pay(&e, &asset, &payer, &order_id, &digest, &items)?;`
  7. Publish `Settled { order_id, digest }` and return `Ok(digest)`.
- Update `settle::pay` parameter type to `&Vec<StandingItem>` (behavior identical: `AlreadySettled` / `OrderConflict` marker check, write marker, 3 SAC transfers).

#### [MODIFY] `contracts/checkout/src/test.rs`, `test_atomicity.rs`, `test_storage.rs`, `test_validation.rs`
- Update all tests for `StandingItem` (both raw Ed25519 and SEP-53 wallet-signed standing grants).
- Add deterministic test cases for: `PriceTooLow` (`price = min_price - 1`), `PermissionExceeded` (setting bit disallowed in `allowed_flags`), `NotYetValid` (`timestamp < valid_from`), `Expired` (`timestamp >= valid_until`), tampered `agreement_digest` or `source` causing grant signature failure, duplicate musician/payee/source, replay (`AlreadySettled` / `OrderConflict`), and atomic rollback when the 3rd SAC transfer fails.

#### Deploy v2 Contract to Stellar Testnet
- Run `./scripts/build-contract.ps1`.
- Deploy to Stellar Testnet using a Friendbot-funded account (`stellar contract deploy --wasm target/wasm32v1-none/release/stemproof_checkout.wasm --network testnet -- --native-sac CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`).
- Capture exact **Contract ID**, **WASM SHA-256**, and deployment **firstLedger** for `packages/stellar/src/identity.ts` and `fixtures/trust/policy.json`.

---

### Phase 2: Rust Packaging, Verification, WASM & CLI (`crates/*`)

Keep `crates/audio` (deterministic PCM mixer and recipe codec), RIFF/STPF framing (`crates/package/src/{riff,sidecar,private,listening,wav}.rs`), and Externalize certificate verification (`crates/verification/src/certificate.rs`, `proof_shape.rs`, `transfers.rs`) intact. Upgrade grants, manifests, digests, signatures, envelope inspection, policy, identity, and scope checks to v2.

#### [MODIFY] `crates/package/src/`
- `scalars.rs`: Change `Schema` expected value to `"stemproof/manifest/2"`.
- `grant.rs`:
  - Update `Item` to match `StandingItem`:
    `slot: u8`, `musician: Hash`, `payee: Address<false>`, `source: Hash`, `min_price: Decimal`, `allowed_flags: u16`, `use_code: u8`, `valid_from: Decimal`, `valid_until: Decimal`, `agreement_digest: Hash`, `grant_signature: Fixed<64>`, `price: Decimal`, `granted_flags: u16`, `terms: Hash`.
  - Update `public(p: &Purchase)` to enforce slot ordering, distinct musician/payee/source, `payee != payer`, `min_price > 0`, `price >= min_price`, `allowed_flags <= 255`, `granted_flags <= 255`, `(granted_flags & !allowed_flags) == 0`, `use_code == 1`, `valid_from < valid_until`, and non-overflowing `total`.
  - Update `validate(p: &Purchase, terms: &[Terms; 3])` to verify all v1 invariants plus: `terms[i].flags == item.granted_flags`, `terms[i].use_code == item.use_code`, `digest::agreement(&terms[i].agreement) == item.agreement_digest`, `terms[i].valid_from.0 >= item.valid_from.0`, `terms[i].valid_until.0 <= item.valid_until.0`, `digest::terms(&terms[i]) == item.terms`.
- `digest.rs`:
  - Update domain prefix in `hash()` from `b"StemProof/v1/"` to `b"StemProof/v2/"`.
  - Replace `quote` / `consent` functions with `agreement(text: &str) -> Hash` (`Sha256::digest(text.as_bytes())`) and `standing_grant(p: &Purchase, x: &Item) -> Hash`.
  - Update `item(p: &Purchase, x: &Item) -> Hash` and `order(p: &Purchase) -> Hash` per Section 3.
- `signatures.rs`:
  - Update `wallet_message` actions to `"publish stem"` and `"sign edition"`.
  - Replace `verify_musician` / `verify_consents` with `verify_standing_grant(p: &Purchase, item: &Item)` and `verify_standing_grants(p: &Purchase)`.
- `edition.rs` & `manifest.rs`:
  - Ensure `Edition` uses `StemProof/v2/edition` via `digest::hash`.
  - Update `crates/package` unit tests.

#### [MODIFY] `crates/verification/src/`
- `agreements.rs`:
  - Verify `digest::agreement(&grant.agreement) == item.agreement_digest`, `digest::terms(grant) == item.terms`, `item.price.0 >= item.min_price.0`, `(item.granted_flags & !item.allowed_flags) == 0`, `grant.flags == item.granted_flags`, `grant.valid_from.0 >= item.valid_from.0`, `grant.valid_until.0 <= item.valid_until.0`.
  - Verify each musician's `StandingGrant` signature (`SIGNATURES` check: `"GRANT_VALID"` / `"BAD_GRANT"`).
  - Verify `Edition` signature (`"EDITION_VALID"` / `"BAD_EDITION_SIGNATURE"`).
- `envelope.rs`:
  - Update `item(x: &Item) -> ScVal` to encode the exact sorted `ScMap` keys of `StandingItem`: `allowed_flags`, `agreement_digest`, `grant_signature`, `granted_flags`, `min_price`, `musician`, `payee`, `price`, `slot`, `source`, `terms`, `use_code`, `valid_from`, `valid_until`.
  - In `matches(p, tx, close)`: verify `p.items.iter().all(|x| x.valid_from.0 <= close && bounds.max_time.0 <= x.valid_until.0)` alongside exact `invocation(p)` equality.
- `settlement.rs`:
  - Call `signatures::verify_standing_grants(p).map_err(|_| "BAD_GRANT")?;`.
  - Check `p.items.iter().any(|x| ledger.close_time() < x.valid_from.0)` -> `Err("NOT_YET_VALID")` and `ledger.close_time() >= x.valid_until.0` -> `Err("EXPIRED")`.
- `policy.rs`:
  - Upgrade schema to `"stemproof/policy/2"`.
  - Make `signers` optional/supplemental for display labels (can have 0+ entries; still validate no duplicate keys/payouts when present).
- `identity.rs`:
  - Keep fail-closed checks for `NO_POLICY`, `DUPLICATE_MUSICIAN`, `DUPLICATE_PAYOUT`, and `PAYOUT_MISMATCH` (if a signer entry exists in `policy.signers` with a different payout).
  - For musicians when `policy` is `Some(p)`: if present in `p.signers` and payout matches, return `Status::Pass` (`"PASS"`). If not in `p.signers` AND `item.musician.0 == item.payee.0`, return `Status::Pass` (`"WALLET_VERIFIED"`, detail `"Musician key matches the on-chain payout Stellar account"`). Otherwise return `Status::Unknown` (`"UNKNOWN_SIGNER"`).
  - For editor when `policy` is `Some(p)`: if present in `p.signers` OR `editor == purchase.payer.0` (decoded), return `Status::Pass`. Otherwise `Status::Unknown` (`"UNKNOWN_SIGNER"`).
- `scope.rs`, `permissions.rs`, `context.rs`, `brief.rs`, `review.rs`:
  - Ensure `scope::evaluate` checks `item.price >= item.min_price`, `(item.granted_flags & !item.allowed_flags) == 0`, `grant.valid_from >= item.valid_from`, `grant.valid_until <= item.valid_until`, `purchased_at` inside `[item.valid_from, item.valid_until)`, and `brief.use_at` inside `[grant.valid_from, grant.valid_until)`.
  - Update `crates/verification` unit tests.

#### [MODIFY] `crates/wasm/src/`
- `lib.rs`:
  - Remove `verify_musician`, `quote_digest`, `consent_digest`.
  - Add:
    - `agreementDigest(text: &str) -> Vec<u8>`
    - `standingGrantDigest(purchaseJson: &[u8], slot: u32) -> Result<Vec<u8>, BindingError>` (or `standingGrantDigest(grantJson: &[u8])` taking a clean standalone `StandingGrantInput` record with `networkId, checkout, nativeSac, slot, musician, payee, source, minPrice, allowedFlags, useCode, validFrom, validUntil, agreementDigest`)
    - `verifyStandingGrant(grantJson: &[u8], signature: &[u8]) -> Result<bool, BindingError>`
  - Keep `verifySignature`, `termsDigest`, `orderDigest`, `editionDigest`, `importMono`.
- `studio.rs`:
  - Remove `singleQuoteDigest`.
  - Keep `validPayout`, `strictJson`, `monoWav`, `checkRecipe`, `render`, `packagePrivate`, `packageListening`, `packageSidecar`, `validateOrder`, `verifyReceipt`.
- `delivery.rs`: Keep `review` and `reviewWithBackup` intact.

#### [MODIFY] `crates/cli/src/`
- Update `main.rs`, `fixtures.rs`, `policy.rs`, `verify.rs` to construct v2 `StandingItem` purchases/manifests and `"stemproof/policy/2"` policies.
- Run `pnpm bindings` to regenerate `dist/stemproof.exe`, `generated/stemproof*`, `packages/stellar/src/generated/checkout.ts`, and `contracts/checkout/abi.json`.

---

### Phase 3: Stellar TypeScript Package (`packages/stellar`)

#### [MODIFY] `packages/stellar/src/identity.ts`
Update `TESTNET_IDENTITY` to the newly deployed v2 contract ID, WASM hash, epoch (e.g., `'testnet-p30-20261217-v2'`), and `firstLedger`. Remove `LEGACY_TESTNET_IDENTITY` if no longer referenced.

#### [MODIFY] `packages/stellar/src/{types,build,inspect,simulate,reconstruct,errors,wallet}.ts`
- `types.ts`: Update `Item` and `Purchase` to v2 `StandingItem` fields (`minPrice`, `allowedFlags`, `useCode`, `validFrom`, `validUntil`, `agreementDigest`, `grantSignature`, `price`, `grantedFlags`, `terms`); add `StandingGrantInput` interface.
- `build.ts`, `inspect.ts`, `simulate.ts`, `reconstruct.ts`: Map `StandingItem` fields to generated `checkout.ts` ScVals/contract args and reconstruct v2 `Purchase` objects from chain transactions/events.
- `errors.ts`: Map contract error codes `4 -> InvalidGrant`, `8 -> PriceTooLow`, `9 -> PermissionExceeded`, `10 -> NotYetValid`.
- `wallet.ts`:
  - Remove `'playground'` from `WalletId` and remove the `/playground` path guard.
  - Simplify `PayoutWallet` interface: keep `account`, `walletId`, `walletName`, `sign`, `signApproval(action: 'publish stem' | 'sign edition', digest)`, `funded()`, `balance()`, `disconnect()`. Remove `unlockTransfer`, `signLogin`, `proveEditor`, `provePayout`.
  - Keep Freighter/Varial, xBull, LOBSTR, Hana, Albedo, and `fundTestnetAccount()`.

#### [DELETE] Legacy 5-Wallet Playground Files
- `packages/stellar/src/playground.ts`
- `packages/stellar/src/playgroundStore.ts`
- `packages/stellar/src/playground.test.ts`

Update `packages/stellar/src/*.test.ts` (`transaction.test.ts`, `simulate.test.ts`, `lookup.test.ts`, `wallet.test.ts`).

---

### Phase 4: Fresh v2 Testnet Demo Fixtures (`fixtures/` & `scripts/`)

Execute a real fixture generation pass against Stellar Testnet (using free Friendbot XLM) so `pnpm demo` and the offline verifier showcase genuine v2 on-chain activity:

1. Reuse the 3 deterministic canonical mono WAVs in `fixtures/audio/{drums,bass,keys}.wav` (and `mix.wav`).
2. Create 3 distinct Testnet keypairs (Musician 0/1/2) and 1 Producer/Payer Testnet keypair; fund via Friendbot.
3. Each Musician signs a real v2 `StandingGrant` over their stem (`2 XLM`, `3 XLM`, `4 XLM`, full edit permissions).
4. Producer executes **2 real v2 Stellar Testnet checkouts** for `Campaign A` (`Northstar Spring`) and `Campaign B` (`Northstar Winter`) with identical mix audio recipe.
5. Collect real 64-ledger Stellar archive proofs via `receipt-service` / `exnode` into `fixtures/receipts/a/proof.json` and `fixtures/receipts/b/proof.json`, plus `order.json` and `capture.json`.
6. Generate v2 signed `fixtures/masters/a.wav`, `fixtures/masters/b.wav`, `fixtures/masters/recut.wav` (reusing Campaign A's purchase), `fixtures/masters/stripped.wav`, and `fixtures/masters/a.stpf`.
7. Write `fixtures/trust/policy.json` (`stemproof/policy/2`) and `fixtures/trust/deployment.json` matching the v2 deployment.
8. Regenerate `fixtures/tampered/{sample.wav,receipt.wav,index.json}` using `scripts/fixtures/mutate.ts` and update all SHA-256 entries in `fixtures/index.json`.
9. Update `scripts/check-fixtures.ps1`, `scripts/check-enrollment.ps1`, `scripts/fixtures/index.mjs`, and `scripts/build.ps1` for `stemproof/manifest/2` and `stemproof/policy/2`.

---

### Phase 5: Catalog & Receipt Backend (`apps/workspace-service`)

#### [NEW] `apps/workspace-service/src/catalog-schema.sql` (Strictly Additive)
```sql
CREATE TABLE IF NOT EXISTS catalog_stems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot smallint NOT NULL CHECK (slot IN (0, 1, 2)),
  title text NOT NULL,
  artist_name text NOT NULL,
  musician_key text NOT NULL,
  payee_wallet text NOT NULL,
  source_digest text NOT NULL,
  frames integer NOT NULL CHECK (frames > 0 AND frames <= 1440000),
  min_price_stroops bigint NOT NULL CHECK (min_price_stroops > 0),
  allowed_flags integer NOT NULL CHECK (allowed_flags >= 0 AND allowed_flags <= 255),
  use_code smallint NOT NULL DEFAULT 1 CHECK (use_code = 1),
  valid_from bigint NOT NULL,
  valid_until bigint NOT NULL CHECK (valid_until > valid_from),
  agreement_text text NOT NULL,
  agreement_digest text NOT NULL,
  grant_signature text NOT NULL,
  network_id text NOT NULL,
  checkout_contract text NOT NULL,
  object_key text NOT NULL UNIQUE,
  seeded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS catalog_stems_slot_created ON catalog_stems (slot, created_at DESC);

CREATE TABLE IF NOT EXISTS license_orders (
  order_id text NOT NULL,
  payer_wallet text NOT NULL,
  order_digest text NOT NULL,
  tx_hash text NOT NULL,
  ledger integer NOT NULL,
  stem_ids uuid[] NOT NULL,
  total_stroops bigint NOT NULL,
  campaign_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payer_wallet, order_id)
);
CREATE INDEX IF NOT EXISTS license_orders_payer ON license_orders (payer_wallet, created_at DESC);
```
Ensure `receipt_jobs` (used by `hostedReceipts.ts`) also uses `CREATE TABLE IF NOT EXISTS`. Never issue `DROP`, `TRUNCATE`, or `DELETE` against existing production tables.

#### [NEW] `apps/workspace-service/src/catalog.ts`
Implement a clean Hono service with:
- `GET /ready` — Postgres `SELECT 1` readiness check.
- `GET /api/v2/capabilities` — returns `{ network, profile, checkout, nativeSac, deploymentWasmHash, firstLedger, validatorsSha256, catalogReady: true }`.
- `GET /api/v2/trust` — returns `{ policy, validators }` (`stemproof/policy/2` JSON + `validators.toml` matching the active Testnet v2 deployment).
- `GET /api/v2/stems` — returns all active published stems with full `StandingGrant` metadata, sorted by `slot` and `created_at DESC`.
- `GET /api/v2/stems/:id/audio` — streams the validated mono 48 kHz 16-bit PCM WAV from R2 (`Cache-Control: public, max-age=3600, immutable`).
- `POST /api/v2/stems` — accepts multipart or JSON+WAV payload:
  1. Parses and validates canonical mono 48 kHz 16-bit PCM WAV (`<= 30s`) using `stemproof-wasm` (`importMono`), checking `source_digest` matches.
  2. Validates `slot`, `title`, `artistName`, `payeeWallet` (`validPayout`), `minPriceStroops > 0`, `allowedFlags` (`0..=255`), `useCode === 1`, `validFrom < validUntil`, and `agreementText` (`1..=16,384` UTF-8 bytes, no NUL/unsafe control chars).
  3. Recomputes `agreement_digest` and `standing_grant` digest via `stemproof-wasm` and verifies `grantSignature` against `musicianKey` (SEP-53 `"StemProof: publish stem"` when `musicianKey == account(payeeWallet)`, or raw Ed25519). Rejects invalid signatures with HTTP `400`.
  4. Uploads WAV bytes to R2 under `catalog/<uuid>.wav` and inserts row into `catalog_stems` (removing the R2 object if the DB insert fails).
- `POST /api/v2/orders` & `GET /api/v2/orders?payer=<G...>` — persists and lists settled Testnet orders for history and archive proof recovery (rejects invalid Stellar addresses or malformed hashes).
- `seedDefaultStems(sql, storage)` — idempotently seeds 4 real signed Testnet stems when `catalog_stems` is empty (using deterministic funded Testnet demo accounts and real `StandingGrant` signatures):
  - Slot 0 (`Drums`): **Drums — Tight Kit** by Maya · `2 XLM` · all edits allowed (`flags = 127`)
  - Slot 1 (`Bass`): **Bass — Warm Sub** by James · `3 XLM` · all edits allowed (`flags = 127`)
  - Slot 1 (`Bass`): **Bass — Locked Gain** by Devon · `3 XLM` · gain disallowed (`flags = 111`, bit 16 cleared) so judges can trigger real on-chain/UI rule enforcement immediately
  - Slot 2 (`Keys`): **Keys — Rhodes Pulse** by Sofia · `4 XLM` · all edits allowed (`flags = 127`)

#### [MODIFY] `apps/workspace-service/src/index.ts`, `config.ts`, `hostedReceipts.ts`
- Wire `catalog` routes, `/ready`, and `/v1/receipts/*` (`hostedReceipts`). Remove all legacy `playground`, `service`, and `authority` wiring.
- Keep `config.ts` clean (remove `WORKSPACE_AUTHORITY*` and `PLAYGROUND_*` env requirements while tolerating unused env vars if still set on Heroku).

#### [DELETE] Legacy 5-Person Backend & Signer Service
- Delete `apps/workspace-service/src/service.ts`, `auth.ts`, `authority.ts`, `deliveries.ts`, `enrollment.ts`, `playground.ts`, `profile.ts`, `projects.ts`, `signing-server.ts`, `trust.ts`, `schema.sql`, `wallet-migration.sql`, `test/playground.live.mjs` (replace with `test/catalog.live.mjs`).
- Delete `apps/signing-service/` completely.
- Update `scripts/package-heroku.mjs`, `scripts/package-vercel.mjs`, `.github/workflows/deploy.yml`, and `.github/workflows/verify.yml` (if present) to remove the signer dyno/deploy job, `/playground` rewrites, and `/api/v1` rewrites, keeping `/api/v2/:path*` and `/v1/receipts/:path*`.

---

### Phase 6: Shared UI (`packages/ui`)

Follow `d:\RealStemProof\.agents\skills\impeccable\SKILL.md`: preserve StemProof's existing visual tokens (`packages/ui/src/theme.css`), typography (`Inter Tight` + `IBM Plex Mono`), vinyl/sleeve tactile artifacts, and Operate-mode precision.

#### [MODIFY] `packages/ui/src/{Journey,AppShell,workspacePath,index}.ts(x)`
- Simplify `navigation()` to 4 clear destinations:
  1. `Studio` (`#studio`)
  2. `Publish` (`#publish`)
  3. `Verify` (`#verify`)
  4. `Demo` (`#listen`)
- Remove `inPlayground`, `teamSection`, `teamLinks`, and invitation badge wiring.
- Rewrite inline Help topics in `Journey.tsx` for the 3-step self-serve workflow (Publish Stem, Studio Mixing & Checkout, Offline Verification).

#### [DELETE] Legacy Multi-Party UI Helpers
- `packages/ui/src/ManagedReview.tsx`
- `packages/ui/src/managedTrust.ts`
- `packages/ui/src/RightsForm.tsx`
- `packages/ui/src/rights.ts`
- `packages/ui/src/delivery.ts`

---

### Phase 7: Frontend Product (`apps/studio` & `apps/verifier`)

#### [NEW] `apps/studio/src/catalog/api.ts`
- Typed client for `GET /api/v2/capabilities`, `GET /api/v2/trust`, `GET /api/v2/stems`, `GET /api/v2/stems/:id/audio` (re-hashing downloaded PCM with `importMono` from `stemproof-wasm` to verify integrity against `stem.sourceDigest`), `POST /api/v2/stems`, `POST /api/v2/orders`, and `GET /api/v2/orders`.

#### [NEW] `apps/studio/src/catalog/audioConvert.ts`
- Inspects uploaded `.wav` bytes with `importMono()` first: if already canonical 48 kHz 16-bit mono PCM (`<= 30s`), passes the exact bytes through untouched.
- Otherwise decodes via `AudioContext.decodeAudioData()`, downmixes and resamples via `OfflineAudioContext(1, Math.min(duration, 30) * 48000, 48000)`, converts Float32 samples to signed 16-bit little-endian PCM, wraps with `monoWav()` from `stemproof-wasm`, and returns `{ wavBytes, pcmDigest, frames, converted: true, summary }`.

#### [NEW] `apps/studio/src/StudioWorkspace.tsx` (`#studio`)
Single, scannable, Operate-mode screen with zero page reloads and zero modal ping-pong:
- **Wallet & Network Header:**
  - Shows Stellar Testnet status, connected external wallet G-address (Freighter/Varial, xBull, LOBSTR, Hana, Albedo), and live XLM balance.
  - If connected wallet has `0` XLM (unfunded on Testnet), shows a 1-click **Fund Testnet Account (Friendbot)** button calling `fundTestnetAccount()`.
- **Band 1 — Stem Catalog & Live Waveform Mixer:**
  - 3 slot selectors (`Drums`, `Bass`, `Keys`) populated from `GET /api/v2/stems`, defaulting to the 3 standard catalog stems (`Maya`, `James`, `Sofia`) so playback works immediately before connecting a wallet.
  - Each stem option displays Title, Artist, Minimum Price (`XLM`), and compact Permission Badges (`Trim`, `Offset`, `Gain`, `Mute`, `Recut` — clearly highlighting restrictions like `Gain locked`).
  - Integrates existing `apps/studio/src/timeline/Studio.tsx`, `Track.tsx`, `Transport.tsx` for real-time playback and mixing.
  - **Real-Time Standing Grant Enforcement:** Whenever the arrangement uses an edit disallowed by any selected stem's `allowedFlags` (e.g., `Gain` on Devon's locked-gain Bass), displays an inline alert naming the stem, artist, and disallowed operation, and blocks checkout.
- **Band 2 — Campaign Brief & Atomic 3-Musician Checkout:**
  - Clean pre-filled editable brief (`Client: Northstar`, `Campaign: Northstar Spring`, UTC validity window, `Allow 6s recuts` toggle).
  - Transparent 3-row payout breakdown showing each musician's Stellar G-address, minimum price, and total XLM (plus optional per-slot price adjustment `>= min_price`).
  - Primary CTA: **Pay 3 Musicians on Stellar Testnet**.
- **Band 3 — Two-Stage Proof, Signing & Delivery (+ Recent Orders & Recut):**
  - **Stage A (~5s) Live Settlement Card:** Immediately after transaction confirmation, shows Ledger #, Tx Hash with Stellar Expert link, and live RPC before/after balance deltas (`+2 / +3 / +4 XLM`) for all 3 musician G-addresses.
  - **Stage B (Non-Blocking Background) Archive Proof Tracker:** Registers the tx hash with `/v1/receipts`, persists recovery journal to IndexedDB + `/api/v2/orders`, and displays a live 64-ledger checkpoint countdown (`N ledgers until offline archive seal`) alongside a quick link to test the pre-checkpointed Demo WAV offline immediately (`#listen`).
  - **Sealed Delivery Actions:** Once archive proof completes, 1-click **Sign & Download Licensed WAV** (signs `Edition` via external wallet SEP-53 `"StemProof: sign edition"`), **Download `brief.json`**, **Download Review Kit**, **Open in Verifier**, and **Create 6s Recut** (via existing `RecutPanel` when all 3 stems permit recuts).
  - **Recent Orders Drawer/Tab:** Lists orders from IndexedDB + `/api/v2/orders?payer=...` so users can resume archive proof collection or re-export without double-paying.

#### [NEW] `apps/studio/src/PublishStem.tsx` (`#publish`)
Clean 1-page creator flow:
- **1. Audio Upload & Preview:** Drag-and-drop `.wav` upload with automatic 48 kHz mono PCM normalization (`audioConvert.ts`), live audio playback + waveform preview, conversion summary (if converted), and canonical SHA-256 PCM digest.
- **2. Standing Terms:** Slot (`Drums` / `Bass` / `Keys`), Title, Artist Name, Minimum Price in XLM, Allowed Edit Permissions checkboxes (`Distribute`, `Source handoff`, `Trim`, `Offset`, `Gain`, `Mute`, `Recuts`), Validity Window (defaults to now -> +1 year), and editable License Agreement text.
- **3. Sign & Publish:** Displays the exact `StandingGrant` digest and connected wallet's Stellar payout G-address -> 1 click **Sign Standing Grant & Publish** -> wallet signs SEP-53 `"StemProof: publish stem"` -> `POST /api/v2/stems` -> success state with **Open in Studio** button (passing `?stem=<id>` so the newly published stem is automatically selected in its slot).

#### [MODIFY] `apps/studio/src/` & `apps/verifier/src/`
- `apps/studio/src/App.tsx` & `HostEntry.tsx`: Thin wrapper initializing `stemproof-wasm` and routing between `StudioWorkspace` (`#studio`, `#orders`) and `PublishStem` (`#publish`).
- `apps/studio/src/wallet/WalletContext.tsx`: External wallets only.
- `apps/studio/src/orders/`: Adapt `approve.ts`, `capture.ts`, `db.ts`, `journal.ts`, `reconcile.ts`, `submit.ts`, `CheckoutReview.tsx`, `OrderHistory.tsx`, `PaymentStatus.tsx` to v2 `StandingItem` + `StemProof/v2/` digests.
- `apps/studio/src/export/` & `apps/studio/src/recut/`: Adapt `Edition` signing and `Manifest` (`stemproof/manifest/2`) assembly to v2.
- `apps/verifier/src/main.tsx`, `Workspace.tsx`, `App.tsx`, `Listening.tsx`, `Agreements.tsx`, `Payments.tsx`, `Findings.tsx`, `TrustInputs.tsx`:
  - Route cleanly between `/` (`Landing`), `#listen` (60s Offline Demo), `#studio` / `#publish` (`StudioHost`), and `#verify` / `#brief` (Offline Verifier).
  - Remove `PlaygroundBoundary`, `Delivery.tsx`, `Sharing`, and `TopbarControls` invitation counter.
  - Update `Landing.tsx` and `landing/chapters.ts` CTAs/copy to feature **Try 60s Offline Demo**, **Open Licensing Studio**, and **Publish a Stem**, removing all references to Playground mode, 5 roles, PGP transfers, and invitations.

#### [DELETE] Legacy 5-Person Frontend Files
- `apps/studio/src/Playground.tsx`
- `apps/studio/src/Team.tsx`, `Inbox.tsx`, `Room.tsx`, `room.css`, `Sharing.tsx`, `shareContext.ts`, `Contributor.tsx`, `Handoff.tsx`, `AccountBoundary.tsx`, `AccountMenu.tsx`, `WalletSignIn.tsx`, `ProjectSync.tsx`, `Library.tsx`, `DraftPreview.tsx`, `Sleeve.tsx`, `Progress.tsx`, `Settings.tsx`
- `apps/studio/src/offers/` (entire directory)
- `apps/studio/src/trust/` (entire directory)
- `apps/studio/src/welcome/` (entire directory)
- `apps/studio/src/demo/DemoStart.tsx`, `apps/studio/src/demo/LiveOrder.tsx`
- `apps/studio/src/orders/ProjectForm.tsx`, `People.tsx`, `RightsImport.tsx`, `RightsReview.tsx`, `BriefComparison.tsx`, `LicenseReminders.tsx`, `paymentUpdate.ts`, `assignments.ts`
- `apps/verifier/src/Delivery.tsx`
- Remove `openpgp` from `package.json` and `pnpm-lock.yaml` if unused anywhere else.

---

### Phase 8: Tests, Packaging, Docs & Final Verification Gates

- Delete obsolete 5-person Playwright/Vitest specs (`full-orbit-musician.spec.ts`, `people.spec.ts`, `delivery.spec.ts`, `full-orbit-trust.spec.ts`, `onboarding.spec.ts`, `project.spec.ts`, etc.).
- Ensure all 5 required test directories in `scripts/test.ps1` remain populated and deterministic (zero `.skip`/`.todo`/`#[ignore]`, zero live network calls in deterministic suites, every `tests/e2e/*.spec.ts` imports `./offline`):
  - `tests/signing/`: v2 `StandingGrant` digest parity across TS/WASM/Rust, SEP-53 `"StemProof: publish stem"` and `"StemProof: sign edition"` verification.
  - `tests/parity/`: CLI vs. WASM review parity on valid, wrong-brief, wrong-permission, price-too-low, and 1-sample tampered WAVs.
  - `tests/replay/`: v2 offline settlement verification, rollback/conflict checks, order recovery.
  - `tests/service/`: `catalog.ts` unit & Postgres tests (WAV validation, valid/tampered `StandingGrant` signature checks, idempotent seeding, non-destructive additive `catalog-schema.sql`).
  - `tests/e2e/`: Landing + 60s Offline Demo (`pnpm demo -Check -Port 5307`), Publish Stem (including stereo 44.1 kHz WAV auto-conversion) -> Studio catalog selection, real-time locked-permission rejection, checkout review, Offline Verifier pass/fail/tamper/sidecar/recut, 390px mobile layout, and accessibility checks.
- Replace `apps/workspace-service/test/playground.live.mjs` with `apps/workspace-service/test/catalog.live.mjs` exercising the complete live Testnet flow against an isolated disposable PostgreSQL 17 cluster + local object dir + local `exnode` collector: publish a fresh stem -> select it in Studio -> execute real Testnet checkout paying 3 musician accounts -> verify RPC balance deltas -> wait for 64-ledger archive checkpoint -> download signed WAV -> verify offline `Pass` -> switch brief -> verify offline `Fail`.
- Update `scripts/package-vercel.mjs`, `scripts/package-heroku.mjs`, `README.md`, `docs/operations/vercel-heroku.md`, `docs/release/deployments.md`, and `docs/release/transactions.md`.

---

## 5. Verification Gates (Must All Pass Before Completion)

1. `pnpm typecheck` — builds bindings, verifies TypeScript across root and all workspace packages (`exit 0`).
2. `pnpm test` — runs `cargo`, `vitest`, `signing`, `replay`, `service`, and `browser` suites with 0 skipped and 0 flaky tests (`exit 0`).
3. `pnpm build` — verifies `stemproof_checkout.wasm` hash equals `TESTNET_IDENTITY.deploymentWasmHash`, builds standalone `verifier.html`, `studio-offline.html`, `stemproof.exe`, and passes `check-dist.ps1`, `check-fixtures.ps1`, `check-enrollment.ps1` (`exit 0`).
4. `pnpm demo -Check -Port 5307` — verifies the offline A/B comparison and example downloads in headless Chromium (`exit 0`).
5. `node apps/workspace-service/test/catalog.live.mjs ...` — verifies end-to-end live Stellar Testnet checkout, 3-way balance deltas, archive proof collection, and offline verifier `Pass`/`Fail`.
6. Visual UI inspection across desktop (`1280px`) and mobile (`390px`) via `.agents/skills/impeccable/scripts/impeccable shot` (zero layout overflow, consistent typography/palette, clear visual hierarchy).

---

## 6. Guardrails & Known Pitfalls

- `scripts/test.ps1` rejects any `#[ignore]`, `.skip`, `.todo`, `.fixme`, live env vars (`STELLAR_*`, `STEMPROOF_*`, `EXNODE_*`), or network imports in deterministic tests, requires non-empty suites in `tests/{signing,parity,replay,service,e2e}`, and requires every `tests/e2e/*.spec.ts` to import `./offline`.
- `scripts/build.ps1` enforces an exact SHA-256 match between compiled `target/wasm32v1-none/release/stemproof_checkout.wasm` and `TESTNET_IDENTITY.deploymentWasmHash`, plus exact hashes in `fixtures/index.json` and `scripts/fixtures/mutate.ts`.
- `scripts/build-bindings.ps1` pins `wasm-bindgen 0.2.130` and runs with `CARGO_NET_OFFLINE=true`; avoid introducing uncached Cargo crates.
- Never run destructive SQL against the production database in `.env`; always run backend integration tests against a disposable local PostgreSQL 17 cluster.
- Keep SEP-53 message prefixes identical across `contracts/checkout/src/hash.rs`, `crates/package/src/signatures.rs`, `packages/stellar/src/wallet.ts`, and `apps/workspace-service/src/catalog.ts`.
- Zero emojis anywhere in UI, docs, tests, or logs.
