# v1 • Independent review and reporting

Implements FR-001–006 and FR-014–016. The GUI and native CLI share the Rust review function, reason codes and JSON result. Neither trusts the sender to select a campaign or trust policy.

## External inputs

Use separate file pickers. Never follow paths or URLs supplied by a package. Apply the [manifest scalar rules](media.md) to the input JSON. Limit each external file to 128 KiB and each plain-text label to 120 characters. Validate IDs, dates, key lengths, roles, duplicates and nonzero quorum thresholds.

| File | Required fields |
|---|---|
| `brief.json` | `schema="stemproof/brief/1"`, campaignId, label, recipientId, useCode, useAt (UTC seconds) |
| `policy.json` | `schema="stemproof/policy/1"`, policyId, issuedAt, networkPassphrase, epoch, firstLedger, lastLedger, protocol=30, nativeSac, checkout, deploymentWasmHash, validatorFileSha256, signers |
| `validators.toml` | Independent Externalize network, organizations, thresholds and validator keys. Require the exact SHA-256 in the policy. |

Each signer entry contains participantId, role (musician or editor), publicKey, displayLabel and approved payout G for a musician. Match roles separately even where one participant holds both. Policies are reviewed snapshots for a ledger interval. Validate checkout deployment and code at enrollment, distribute policy and checksums separately, and disclose this trust assumption. Never imply that an invocation proof independently authenticates deployed code. Unknown policy coverage or an unrecognized key remains unknown.

For a live judge session, a separate reviewer checks the network epoch, deployment and validator snapshot independently. Have each participant confirm their role, public key fingerprint and payout address over a separate trusted channel. For team-controlled identities, compare these with the operator's separate local key and payout records and label the demonstration explicitly. The reviewer enrolls the verified entries in a new session policy before the order is frozen. Set coverage to the intended ledger interval and confirm the actual purchase is covered after settlement. Never copy a roster from an offer, receipt, WAV or the studio's generated suggestions into trusted state automatically. Unconfirmed keys remain unknown and cannot pass checkout review. Preserve the previous policy for historical examples.

## Offline interface

```text
stemproof verify MASTER.wav [--backup FILE.stpf] [--brief brief.json]
  [--policy policy.json --validators validators.toml] [--json]
```

Exit 0 for all pass, 1 for any contradiction or malformed package, 2 for incomplete review without contradiction, 3 for usage or I/O error. Write machine results to stdout and diagnostics to stderr. Do not log agreement text. The verifier HTML exposes the same input options, a table of findings, fingerprints, evidence details, PDF export and original agreement downloads. Include a visible offline indicator and date the policy. Changing a file, trust input or brief invalidates prior results.

```text
schema = "stemproof/review/1"
overall = pass | fail | unknown
context = {campaignId, recipientId, useCode, useAt, policyId, policyHash,
           policyDate, editionDigest, masterDigest, orderDigest, txHash,
           networkId, ledger, purchasedAt}
findings[] = {check, target, status, reason, detail, expected, actual}
```

Use null for unavailable values. Findings are ordered by check below, then by slot, then reason. Include the structural finding for the package. Preserve verified facts and label unverified values as claimed. Recompute [the independent checks](../data-model.md) whenever the backup or brief changes.

| Check | Positive evidence | Example negative or unavailable result |
|---|---|---|
| Structure | One supported bounded package | `DUPLICATE_CHUNK` fails. `EVIDENCE_MISSING` or `UNSUPPORTED_VERSION` leaves dependent claims unknown. |
| Audio | All source hashes, signed recipe's rendered PCM, master hash and actual samples agree | `SOURCE_MISMATCH` names the slot. `PCM_MISMATCH` gives first frame and channel. |
| Recognition | All three musicians, payout bindings and editor match the external roster | `UNKNOWN_SIGNER` shows the fingerprint. A known musician with a conflicting payout fails. |
| Signatures | Private commitments, ordered consents and edition signature verify | `TERMS_CHANGED`, `BAD_CONSENT` or `BAD_EDITION_SIGNATURE`. A valid unfamiliar key still passes cryptography. |
| Scope | Every grant matches the brief and recipe, including the [initial arrangement rule](checkout.md#initial-arrangement-authorization), [private delivery rule](media.md#delivery-rules), use period, recipient, editor and edit rights | `CAMPAIGN_MISMATCH` identifies both IDs. `NO_BRIEF` or `REVIEW_TERMS` requires human review. Invalid consent cannot grant permission. |
| Settlement | [Receipt algorithm](receipts.md) passes against the purchased order | `WRONG_ORDER` or `PAYOUT_MISMATCH` fails. `NO_POLICY` or `PROOF_INCOMPLETE` is unknown. |

A one-sample change fails audio while the original signed digest can remain mathematically valid. A different valid campaign fails scope alone. Compare the editor with the key named by every grant independently of roster recognition. Never suppress an unrelated result after another check fails.

## Distribution and PDF

Ship a checksum for the offline HTML and CLI independently of demo media. Bundle fonts, CSS, WASM and scripts. Disallow network connections, third-party assets, dynamic code and active document content. Use a build-generated script hash and allow WASM compilation. Parse untrusted inputs with bounded memory and time. Escape all labels and agreement text. Do not depend on service workers, local storage, login or an HTTP origin.

Render the PDF locally with a bundled licensed font and a supported-glyph check. Embed a licensed ASCII fallback covering printable ASCII. If a field cannot be rendered faithfully, label it “Escaped Unicode” and display its original Unicode code points in order using ASCII `U+XXXX` tokens (at least four uppercase hex digits, separated by spaces). Wrap only between tokens and paginate the complete field. Use this path also for unsupported text shaping and direction controls. Continue report generation for otherwise valid input, preserve the original bytes in the separate text download and include their hashes. Test mixed scripts, combining marks, emoji and long unsupported strings. Never replace a missing character with an empty box or a different name. Include generation date, requested project and use, reviewed edition, original purchase date, participant labels or fingerprints, per-slot terms and permissions, payment amounts and reference, network, dated policy hash, individual findings, unresolved items and backup use. Preserve pass, fail and unknown explicitly in text. Export original agreement bytes as separate named text files with hashes, marking mismatches unverified. Offer these only when present. Never present a redacted summary as the signed original.

Include this statement in the UI and report. **Signatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance.**
