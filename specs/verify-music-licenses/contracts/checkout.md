# v1 • Consent and checkout

Implements FR-005 and FR-007–012. See [media bytes](media.md), [receipt checks](receipts.md) and [trust inputs](review.md).

## Signing bytes

`H(label, fields...)` is SHA-256 over ASCII `StemProof/v1/`, the literal label, one zero byte, then the specified fields in order. Concatenate fixed-width fields directly. All integers here are unsigned big-endian unless stated otherwise. Use raw 32-byte SHA-256 digests and Ed25519 public keys. Decode and checksum Stellar addresses first. Use the raw 32-byte payload under the specified G or C type. IDs and salts are independent cryptographically random 32-byte values. Network ID is SHA-256 of the exact UTF-8 passphrase. Sign raw digest bytes using Ed25519, producing 64 bytes. No text prefix, hex conversion or signature prehash mode.

| Name | Ordered preimage after domain |
|---|---|
| `terms` | Private salt, campaign ID, recipient ID, editor public key, use code u8, validFrom u64, validUntil u64, permission flags u16, initial arrangement field, agreement byte length u32, original UTF-8 agreement bytes |
| `item` | Slot u8, musician public key, source digest, terms digest, payout G, price u64 in stroops, acceptBefore u64 |
| `quote` | Network ID, checkout C, native asset C, payer G, order ID, item digest for the quoted slot |
| `order` | Network ID, checkout C, native asset C, payer G, order ID, item digests for slots 0, 1, 2 |
| `consent` | Order digest, slot u8 |
| `edition` | Order digest, transaction hash, editor public key, recipe bytes defined in [media](media.md), master digest |

Use the row name as the label. Each musician signs their own `consent`. The editor signs `edition`. Hash source and master with the format-specific labels in the media contract. Signatures are outside every order preimage. There is no JSON serialization dependency. Build shared vectors with expected bytes, digest and signature verification across contract, native Rust, browser and client. Mutate each field independently.

Slots 0, 1, 2 mean drums, bass, keys. Use code 1 means the specified advertising campaign. Permissions are bit 0 finished listening distribution, 1 recipient source handoff, 2 trim, 3 entrance offset, 4 gain, 5 mute, 6 recut and 7 human review required. Reject reserved bits. Require `validFrom < validUntil` with an inclusive start and exclusive end. The acceptance deadline is separate. Keep original agreements verbatim, 1–16,384 UTF-8 bytes each, no NUL or unsafe control characters. Never infer additional rights from prose. Flag conflicts for review.

### Initial arrangement authorization

This is the pre-release v1 definition. The mandatory JSON field `initialRecipe` in each private terms record is either null (encode one byte 0) or the exact 57-byte [recipe](media.md) in lowercase hex (encode one byte 1 followed by those bytes). Reject omission, any other tag or length, and a committed recipe whose kind is not 0. Include the field inside the salted terms hash. This binds the arrangement to the three ordered source digests via the signed order without exposing the recipe on-chain.

If all grants allow recuts, require null in all three. If any denies recuts, require the same non-null initial recipe in all three. The producer assembles that recipe before freezing offers. Musicians inspect its duration and each track's trim, entrance, mute and gain. Show their own source and the full ordered public items at final approval. A restriction discovered during quoting requires renewed matching quotes. Reject an unauthorized operation even in a committed recipe. Reject mixed, absent or inconsistent commitments before payment. Perform the same checks in the independent verifier. A change after settlement requires fresh permission through a new order.

### Preliminary quote file

Use `stemproof/quote/1`. The file is private, bounded to 128 KiB and follows the [manifest scalar rules](media.md). Accept exactly these fields.

```text
{schema, networkId, checkout, nativeSac, payer, orderId, item, privateTerms, quoteSignature}
item = {slot, musician, source, terms, payee, price, acceptBefore}
```

The producer first shares an unsigned request privately with the common order identifiers, slot, desired use, source, editor, intended recipient and any proposed initial recipe. The musician verifies these inputs independently, chooses price and deadline, generates their own salt and signs `H("quote", …)` with the musician key. Use the exact row above. `item.terms` is the digest of the supplied private terms, and `quoteSignature` is 64 bytes. The producer rehashes terms and local PCM, checks the musician and payout against the independent roster, verifies the signature, order context, expiration and slot, then displays the quote. Reject unknown versions, extra fields, stale or conflicting quotes. An identical reimport is idempotent. Require explicit replacement of a still-open quote and invalidate existing consents on any change. Keep only the accepted quote per slot active. A quote signature is never valid in the consent domain. Exclude preliminary files from the public invocation and delivered WAV.

## Collaborator flow

1. The producer exchanges draft terms and source fingerprints privately. Each musician returns a signed quote with a price, destination, public signing key and salted terms commitment. Confirm keys and payout addresses independently.
2. Freeze the three public items only after all quotes and any initial recipe pass the above checks. Send each musician the exact ordered public order plus their private preimage, recording and terms. Show network, payer, project, edits, amount, deadline and destination. Recompute the hashes before signing. Return the signature and private terms directly to the studio. Changed items require replacement quotes for affected slots and a fresh round of all three consents.
3. For file exchange use the JSON representations in [media](media.md) with schema `stemproof/offer/1` (purchase without signatures, own slot and own terms) and `stemproof/consent/1` (slot, order digest, private terms and consent signature). Transfer the source separately. Refuse mismatched responses.
4. Generate local Ed25519 keys separately from the wallet. For portability, wrap PKCS#8 via Web Crypto with AES-256-GCM, a fresh 12-byte IV, 128-bit tag and a passphrase-derived key (PBKDF2-HMAC-SHA256, 600,000 iterations, fresh 16-byte salt). Bind key purpose and public key as authenticated data. Require a strong passphrase, validate key pairs on unlock and import as non-exportable for signing. Store the encrypted key file separately under its owner's control. Never upload it. Test capability before relying on an offline browser.

## Soroban interface

```text
__constructor(native_sac: Address)
checkout(payer: Address, order_id: BytesN<32>, items: Vec<Item>) -> BytesN<32>
settled(payer: Address, order_id: BytesN<32>) -> Option<Marker>

Item   = {slot: u32, musician: BytesN<32>, source: BytesN<32>,
          terms: BytesN<32>, payee: Address, price: u64,
          accept_before: u64, signature: BytesN<64>}
Marker = {digest: BytesN<32>, ledger: u32}
```

Deploy once per network with its independently derived native SAC. Provide no setter, upgrade, reset or withdrawal method. Verify the deployment before allowlisting it. Read network ID and checkout address from the environment. Convert slot to u8 only after validating it. Keep the private preimages off-chain. Public recording hashes can reveal reuse of a known recording. Salt prevents straightforward guessing of the private terms.

1. Require full call authorization by payer via `require_auth()`. The client permits a plain payer-source transaction, one invoke operation, source-account authorization including the nested transfers, no alternate operation source, memo, muxed addresses or fee bump. Decode and compare wallet output to the reviewed body before broadcast.
2. Require exactly three ordered items with distinct musician keys, source digests and payees. Use G accounts distinct from payer for recipients. Reject zero prices and checked arithmetic overflow. Require ledger timestamp strictly before each deadline. Verify all three consents. The host may trap on a bad signature. Preflight each locally to name the affected musician.
3. Consult persistent storage keyed by payer and order ID. Reject an existing marker before transferring. The client reads the marker to distinguish a completed duplicate from a conflicting digest. Never pay in response to either case. Simulation must include any storage restoration. An unavailable archived record is inconclusive.
4. Write the persistent marker and invoke three native SAC transfers in slot order with exact i128 amounts. Propagate every failure so all effects roll back. Emit one checkout event with topics `[Symbol("settled"), Bytes(order_id)]` and data `Bytes(order_digest)`. Return the same digest. No extra application events.
5. Display the confirmed network fee separately even on failure. Show account creation only from the live account change. Exercise a 20,000,000-stroop payment to a fresh G address on testnet. Use two independent failure tests. In the studio, simulate a third payout below the minimum for a fresh account and stop before wallet signing or broadcast. Expect zero network fees for an unsent attempt. In the Soroban host test, directly execute the real checkout with a controlled failing third transfer and verify that execution reached that call after two successful calls. Compare all opening and closing balances and marker state. Preserve this distinction in SC-003 evidence. Never bypass a failed simulation to create a live failure. Assert that a failed order creates no marker or recipient credits.

Map explicit failures to `Unauthorized`, `InvalidItems`, `Expired`, `InvalidConsent`, `AlreadySettled`, `OrderConflict` or `TransferFailed` where determinable. Preserve unknown host and RPC outcomes for reconciliation. The contract enforces public fields and signatures. The studio and verifier check private commitments, identity, recording bytes and permissions.
