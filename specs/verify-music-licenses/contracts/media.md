# v1 • Rendering, WAV and backup

Implements FR-004 and FR-013–016. [Consent](checkout.md) defines the digest function. [Review](review.md) defines the decision rules.

## Input and recipe

Accept exactly three mono signed PCM16 little-endian sources at 48,000 Hz. Each contains 1–1,440,000 frames. Reject float, compressed, multichannel or resampled inputs. The master is stereo PCM16 little-endian at 48,000 Hz, 1–1,440,000 frames. Hash the exact PCM bytes, excluding RIFF headers and ancillary metadata. Use `H("mono48", frameCount:u32, pcm)` for each source and `H("stereo48", frameCount:u32, pcm)` for the interleaved master.

Recipe bytes use big-endian fields in this order.

```text
rendererVersion:u8 = 1
kind:u8 = 0 original | 1 recut
masterFrames:u32
three tracks in slot order, each
  inFrame:u32, outFrame:u32, startFrame:u32, gainQ16:u32, mute:u8
```

Require `0 <= inFrame < outFrame <= sourceFrames`, `startFrame + outFrame - inFrame <= masterFrames`, gain 0–131072 inclusive and mute 0 or 1. Reject overflow. Default is full range, start 0, unity 65536 and audible. A nondefault setting requires the corresponding permission even when muted. Zero gain also requires mute permission. A shorter source range requires trim. A recut additionally requires bit 6 on every grant. All editions must satisfy the actual edit permissions independently of their label. Enforce the [musicians' initial arrangement authorization](checkout.md#initial-arrangement-authorization) before interpreting the editor's label. If any grant withholds bit 6, require kind 0 and exact equality of all 57 bytes with all three committed recipes. A different arrangement signed as an original fails scope with `ARRANGEMENT_MISMATCH`, even if it reproduces the same samples. Missing or inconsistent commitments cannot pass. When all allow recuts, check actual operations on every edition. The verifier makes no claim about how many times identical approved bytes were exported.

For each output frame t, include an unmuted track when `i = t - startFrame + inFrame` falls in its half-open source range. Use signed arithmetic. All other contributions are zero.

```text
s = sum(sample[i] * gainQ16) in i64 across active tracks
rounded = sign(s) * ((abs(s) + 32768) div 65536)
sampleOut = clamp(rounded, -32768, 32767)
write sampleOut to both L and R
```

Round once, ties away from zero. The first release uses dual mono. For each track, inspect the complete contribution over the master interval before summing. Report `muted` if the mute flag is set, `silent` if every selected sample times gain rounds to zero using the same Q16 rule in isolation, otherwise `active`. Zero gain with mute off is silent. Equal and opposite active tracks remain active even if the final mix is silent. Count a final frame as clipped once if its rounded, pre-clamp value lies outside i16. These labels describe signal contribution, not perceived loudness. Label a silent part as paid only when its transfer is verified. Draw peaks from parsed sources. Use rendered buffers for Web Audio preview. Neither device resampling nor browser floating point enters the signed master.

## File layout

Write `RIFF`, u32 little-endian file length minus 8, `WAVE`, then `fmt ` (16-byte PCM format 1), `data` and optionally `stpf`. Each chunk has a four-byte ID, little-endian u32 payload length, payload and a zero pad byte for odd lengths. Exclude padding from chunk length. Require consistent byte rate, block alignment, PCM frame count and exact file end. Cap at 64 chunks, 40 MiB per WAV, 32 MiB per evidence payload. Check all ranges before allocation. Skip bounded unrelated chunks. Reject multiple format, audio or evidence chunks, truncation, overlap, invalid lengths and unsupported format versions. Never execute or render ancillary metadata as markup.

The `stpf` payload and standalone `.stpf` backup are identical bytes. Use ASCII `STPF`, u16 little-endian 1, then five length-prefixed fields. Each prefix is a little-endian u32 byte count. No compression, padding between fields or trailing data.

| Order | Payload | Maximum |
|---|---|---|
| 1 | UTF-8 manifest JSON | 128 KiB |
| 2–4 | Raw mono PCM for drums, bass and keys | 2,880,000 bytes each |
| 5 | Externalize v2 JSON including N's transaction set | 20 MiB |

## Manifest

```text
schema = "stemproof/package/1"
purchase = {networkId, checkout, nativeSac, payer, orderId, items[3]}
item = {slot, musician, source, terms, payee, price, acceptBefore, signature}
privateTerms[3] = {salt, campaignId, recipientId, editor, useCode,
                   validFrom, validUntil, flags, initialRecipe, agreement}
edition = {transactionHash, editor, recipe, masterDigest, signature}
```

Use the listed fields and exact cardinalities. Encode binary values as lowercase hex, Stellar addresses as canonical StrKey, u64 as unsigned decimal strings without redundant leading zeros, smaller integers as JSON integers, and agreement bytes as a UTF-8 string preserving line endings. Recipe is hex of the exact binary recipe. Validate strict types, unique object keys, valid Unicode, depth at most 16 and no unknown v1 fields. Never hash a reserialized JSON object. Recompute each commitment using [the signing bytes](checkout.md).

## Delivery rules

Use this matrix for the advertising campaign, including recuts. Validate input structure, the purchase and consent signatures, requested use and dates, editor authorization, recipe rights and recording hashes first. A failed or unknown prerequisite blocks all exports. An ambiguous agreement flagged for human review blocks automatic approval. Local preview grants no distribution rights.

| All three grant finished distribution (bit 0) | All three explicitly grant source handoff (bit 1) to this recipient | Listening WAV | Private WAV | Backup |
|---|---|---|---|---|
| Yes | Yes | Allow | Allow | Allow |
| Yes | No or unknown | Allow | Block | Block |
| No or unknown | Yes | Block | Block | Block |
| No or unknown | No or unknown | Block | Block | Block |

A missing handoff permission alone or a different requested source recipient blocks private outputs only. A contradictory campaign, inconsistent grant recipients, unknown intended use or invalid consent blocks all delivery. If permissions cannot be established from the signed records, identify the slot and reason. Re-evaluate at the moment of export. Apply the private column to offline review of an embedded or restored private package.

- Export private WAV and backup only after successful local purchase verification, valid editor signature, scoped edits and explicit handoff to the selected recipient in every grant. Show the blocking slot. Allow a permitted finished mix independently of handoff.
- Rebuild the listening WAV from the master with only format and data chunks. Never copy private chunks, file paths, artist metadata or raw stems into it.
- With no evidence, show **Evidence missing**. Accept a backup with a structurally valid stripped WAV. If embedded evidence and backup coexist require byte equality. A backup cannot override malformed or conflicting embedded evidence. Re-run every check including external campaign, recipient and PCM. Identical stripped PCM alone cannot identify its original purchase.
- Keep agreements and sources out of public fixtures unless explicitly cleared for demo publication. Record source attribution, permission, creation method, hashes and deliberate changes in the fixture index.
