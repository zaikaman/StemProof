# US1 · Offline review record

**T117 complete.** The laptop run is recorded below. T072 subsequently passed with VLC on the development PC. On 2026-12-15 the operator authorized Phase 3 implementation while keeping T056, T072 and T117 open. This page separates development-machine checks from independent acceptance. Do not use a browser offline flag as evidence of a disconnected second machine.

## Local development evidence

Windows x64, main cdf0ae0 plus Phase 3 working changes. Testnet purchases are historical and team controlled. The artwork is illustrative and the three audio sources are synthesized. No fresh order, wallet or payment is needed.

| Input | Expected and observed locally |
|---|---|
| Master A, brief A | Pass, ledger 6249523, three matched transfers |
| Master B, brief A | Fail, CAMPAIGN_MISMATCH only, three matched transfers |
| Master A, brief B | Fail, CAMPAIGN_MISMATCH only, three matched transfers |
| Master B, brief B | Pass, ledger 6249541, three matched transfers |
| A with one changed sample | PCM_MISMATCH at frame 1, channel 0 |
| A with B’s receipt | WRONG_ORDER, no certified transfer rows |
| Altered private agreement | TERMS_CHANGED, unchanged signed commitments remain independently checkable |
| Roster without first musician | UNKNOWN_SIGNER, full key available |
| No external brief | NO_BRIEF, overall unknown |
| No policy | NO_POLICY, overall unknown |
| Stripped mix | EVIDENCE_MISSING alone, pass with A backup under brief A |

The local [parity suite](../../tests/parity/review.test.ts) constructs the negative controls from the original fixtures. [Report tests](../../tests/e2e/report.spec.ts) extract text from every page of the downloaded PDFs, check page bounds and reconstruct escaped Unicode. Original agreement downloads are compared directly with the manifest text encoded as UTF-8. The PDF contains private terms. Treat downloads as confidential.

## T117 · Independent cold run

1. Obtain the HTML and Windows CLI from one build. Compare their SHA-256 values to an independently authenticated copy of that build's SHA256SUMS. Obtain the dated policy, validators and expected briefs from the reviewer, separately from the media. Confirm deployment and participant bindings outside the file.
2. On a different Windows PC, record UTC start time, machine and OS, browser version, reviewer and file hashes. Disconnect before opening the HTML from disk in a new browser profile without extensions. Use an empty folder with no other application files.
3. Follow the [offline historical purchase procedure](../../specs/verify-music-licenses/quickstart.md#offline-historical-purchase-check). Run both brief directions and the negative controls above. Preserve the original media. For changed terms use a separate copy with one ASCII letter in an agreement changed at equal byte length. For an unknown key use a separate test copy of the roster policy omitting one musician, without changing the signed purchase.
4. Compare downloaded JSON with native JSON for each case, including order and sample coordinates. Inspect pass, failure and incomplete PDFs and compare the original agreement bytes. Record any request attempts and any dependencies on the build directory. Stop on a false pass.
5. Record UTC end time, observed results, evidence locations, deviations and the reviewer's decision below. Complete the distinct [settlement](../build/hour-36.md) and [portable proof](../build/hour-48.md) checks separately.

### Returned laptop results · 2026-12-15 Bangkok time

The operator ran the portable kit on an ASUS TUF Gaming A15 FA507RC, Windows build 10.0.26200.0 AMD64 on 2026-12-15 +07:00. The operator confirmed that Wi-Fi, Ethernet and tethering were disconnected throughout both runs. Windows reported network availability at both endpoints. That check includes virtual adapters. The active interface was not identified. Disconnection is operator-attested, without a laptop network trace.

All 23 logged input hashes matched the prepared kit, including the release CLI and HTML, both WAVs, the separate Client briefs, dated policy and validator set. This confirms the files used, without establishing any additional real-world identity or deployment attestations.

All 15 native JSON results matched the reference run. The four browser JSON exports were structurally equal to the four native results, including array order, all context fields, three transfers of 2 XLM and the full findings. A passed under A, B passed under B and both crossed cases failed only campaign scope. The two files have identical PCM. Both proof audits passed. Crossed proofs and the borrowed receipt returned WRONG_ORDER. The changed event returned INVALID_PROOF and the wrong network returned NETWORK_MISMATCH. A one-sample change returned PCM_MISMATCH at frame 1, channel 0. The changed agreement returned TERMS_CHANGED and INVALID_GRANT. Unknown signer and missing brief returned UNKNOWN_SIGNER and NO_BRIEF respectively, both incomplete.

All four five-page PDFs contained the corresponding decision, IDs, transaction, three payment amounts and accounts, policy hash, agreement hashes, finding codes and distributor disclaimer. The laptop return contained the four campaign combinations only for browser exports. Negative controls beyond those combinations are evidenced by the laptop CLI. Browser version, fresh profile status, incomplete PDF and downloaded original text files were not documented in this return. Earlier automated browser checks remain separate evidence. The operator reported both WAVs played in the Windows default Media Player. See [the cross-device playback record](../build/hour-48.md).

### Source files and SHA-256

Originals in the operator's Downloads folder. The ZIP contains summary.txt and the 15 native results. Raw agreements and private reports are excluded from the repository.

~~~text
59fefb85cbcaf081cceca28fdd73d736e638db505f4dabe9453cee436f309a72  Results-20261215-054210-801.zip
274827eb4ebc4fd7869f7008e5201ebc1e9fd7a3c7a0d51b858dbe519455b463  review-a-pass.json
fae2f19e3214468b18ad625675591f466d20754077de464cc5e398532cc1d9fb  review-a-pass.pdf
79107dc0d27fc29c659ae0043c45d8b559e42e2c2afdc13054eddfee45f5033c  review-a-fail.json
89d8d09483f09d1a549d5d7a6f39eb73034b2bceab0d4f0cfc8e066c93a14ab3  review-a-fail.pdf
525f027d0d63c11820da2f1a2d02b4e61cfc9dd76ff024bbf06a0da8d83df310  review-b-pass.json
02e47a9de34fa914fe1b918a33ab8550bb519f540800d7c5b3e1108919c94542  review-b-pass.pdf
16922ce840b81832043eb264a1c4a3978cb379cab755fa50c4c6f761c2a28d14  review-b-fail.json
7b3ec1c969e3c4fa502afe0d82815aac7ee8b57ddded3efad6d383496df3e87d  review-b-fail.pdf
~~~
