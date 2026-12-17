# Contract Delta: Soroban Checkout v2.1 & Offline Verifier

**Applies to:** `contracts/checkout`, `crates/audio`, `crates/package`, `crates/verification`, `crates/wasm`, `packages/stellar`

---

## 1. Self-Owned Stems in `contracts/checkout`

### Validation Rules (`contracts/checkout/src/validate.rs`)

Given `payer: Address` and `items: Vec<StandingItem>` (`len == 3`):

1. `items` must have `slot == i` for `i in 0..3`.
2. All 3 `source` digests must be distinct across slots (`items[i].source != items[j].source`).
3. For each slot `i`:
   - `hash::account(&x.payee)?` succeeds.
   - `x.allowed_flags <= 255`, `x.granted_flags <= 255`, `(x.granted_flags & !x.allowed_flags) == 0` (else `Error::PermissionExceeded`).
   - `x.use_code == 1`, `x.valid_from < x.valid_until`.
   - `e.ledger().timestamp() >= x.valid_from` (else `Error::NotYetValid`) and `< x.valid_until` (else `Error::Expired`).
   - **Self-owned vs. Paid external slot:**
     - If `x.payee == *payer`:
       - Require `x.min_price == 0 && x.price == 0` (else `Error::InvalidItems`).
     - Else (`x.payee != *payer`):
       - Require `x.min_price > 0` (else `Error::InvalidItems`).
       - Require `x.price >= x.min_price` (else `Error::PriceTooLow`).
       - Track `paid_count += 1` and `total = total.checked_add(x.price).ok_or(Error::InvalidItems)?`.
   - Distinctness across prior slots:
     - `x.source` must be distinct across all 3 slots.
     - For external paid slots (`x.payee != *payer`), `x.payee` and `x.musician` must be distinct from prior external paid slots. (If the producer owns 2 slots with the same wallet, `x.source` must still be distinct; if `musician` matches `payer`, only `payee == payer` slots may share `payer`'s key.)
4. Require `paid_count >= 1 && total > 0` (else `Error::InvalidItems`) so at least one external musician is paid on every checkout.

### Settlement Rules (`contracts/checkout/src/settle.rs`)

- Write `Key::Order(payer, id)` marker with `order_digest` and `ledger`.
- Iterate `items`:
  - Skip `sac.transfer` when `x.payee == *payer` (where `x.price == 0`).
  - Invoke `sac.transfer(payer, &x.payee, &i128::from(x.price))` for every external paid slot (`x.price > 0`).
- Emit single `Settled { order_id, digest }` event.

### Verification & Envelope Parity (`crates/verification`, `crates/package`, `packages/stellar`)

- **`crates/package/src/grant.rs` (`public()`):** Mirror exact self-owned vs. paid external rules (`paid_count >= 1`, `total > 0`, `payee == payer => min_price == 0 && price == 0`, distinct `source` across all 3 slots, distinct `payee`/`musician` across external slots).
- **`crates/verification/src/envelope.rs` (`invocation()`):** Build `children` `SorobanAuthorizedInvocation` sub-invocations **only** for slots where `x.payee != p.payer` (matching the exact `sac.transfer` calls made by the contract).
- **`crates/verification/src/settlement.rs` & `transfers.rs`:**
  - Expected event count = `paid_count + 1` (one SAC `transfer` event per slot where `x.payee != p.payer`, plus one `Settled` event).
  - Verify each expected external transfer matches `(p.payer, x.payee, x.price)` in slot order.
- **`crates/verification/src/identity.rs` (`order()`):**
  - Permit self-owned slot (`item.payee == purchase.payer && item.musician == purchase.payer`) alongside distinct external musicians/payees; still fail closed on `DUPLICATE_PAYOUT` or `DUPLICATE_MUSICIAN` between distinct external slots.
- **`crates/package/src/signatures.rs` (`verify_standing_grant`):**
  - Still verifies the `StandingGrant` signature for all 3 slots (including self-owned slots) using `StemProof/v2/standing_grant` or SEP-53 `"StemProof: publish stem"` when `musician == account(payee)`.

---

## 2. Production Audio Bounds (120 Seconds)

- **`crates/audio/src/pcm.rs`:** Raise `pub const MAX: usize = 5_760_000;` (120 seconds at 48,000 Hz mono = 11,520,000 PCM bytes; stereo output = 23,040,000 PCM bytes).
- **`crates/package/src/limits.rs`:** Raise `WAV` / `RECORD` / buffer limits proportionally so a 120s private WAV containing 3 mono stems (up to ~34.6 MiB PCM + manifest + archive proof) validates cleanly within the 42 MiB / 64 MiB service and package limits.
- **Recipe compatibility:** `stemproof_audio::recipe::Recipe` (`u32` frame fields for `from`, `to`, `start`, `duration`) already accommodates `5,760,000` frames with no wire format break.
