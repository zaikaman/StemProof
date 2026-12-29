# Acceptance decision • 15 December 2026

> Historical release decision for the 15 December candidate. Several source test paths in this record have since been removed; this is not the current release status. See the [current quickstart](../../specs/marketplace-platform/quickstart.md), [deployment records](deployments.md), and [rehearsal records](../acceptance/marketplace.md).

**Hold release.** All local rows refer to the Windows candidate identified by the [archived 15 December source and artifact hashes](https://github.com/zaikaman/StemProof/blob/31c6d1bbec97e3750fa4ccc2794c8cad0e48720a/docs/release/checklist.md#local-inventory) (indexed under [earlier release records](checklist.md#earlier-release-records)). The [clean build](../acceptance/clean-build.md) records the suite totals and CLI outcomes. A local pass is limited to the exercised inputs. Earlier operator evidence is dated in the linked records and applies to those earlier builds.

SC-002 and SC-006 below map the earlier evidence to the solo rehearsal recorded at that time. The original release decision applies only to that candidate.

| Requirement | Outcome and evidence | Limit |
|---|---|---|
| FR-001 | Passed standalone offline comparison in the historical verifier suite and [prior laptop review](../acceptance/us1.md) | Hosted kit on an independent device pending |
| FR-002 | Passed [finding and verdict parity](../acceptance/adversarial.tsv) | Tested contradictions only |
| FR-003 | Passed [both briefs and missing inputs](../../tests/parity/review.test.ts) | Client must authenticate its brief independently |
| FR-004 | Passed [sample, source and recipe mutations](../acceptance/adversarial.md) | Supported PCM format only |
| FR-005 | Passed [certificate and settlement cases](../../crates/verification/tests/settlement.rs) and [controlled payments](transactions.md) | Historical testnet epoch |
| FR-006 | Passed [offline PDF and original agreements](../../tests/e2e/report.spec.ts) | PDF contains private terms |
| FR-007 | Passed ephemeral signing and revised quotes in the historical signing and browser suites | Fresh independently enrolled session pending |
| FR-008 | Passed project and checkout review in the historical browser suite and [earlier approval](../acceptance/us2.md#t193-evidence) | Hosted wallet approval pending |
| FR-009 | Passed [atomic rollback and preflight](../build/hour-24.md) and [actual account credits](../acceptance/us2.md#t193-evidence) | Host rollback and RPC simulation are separate tests |
| FR-010 | Passed interruption and replay in the historical browser suite and [prior reconciliation](../acceptance/us2.md) | No new live payment |
| FR-011 | Passed restart recovery in the historical browser suite and [historical tab closure](../acceptance/us2.md#t193-evidence) | [Hosted pilot](../acceptance/live-pilot.md) pending |
| FR-012 | Passed canary tests in the historical browser suite and [fixture audit](../../scripts/check-fixtures.ps1) | Clearance covers the controlled demo material only |
| FR-013 | Passed arrangement controls in the historical browser suite and [contribution checks](../acceptance/us3.md) | [Memory target](../acceptance/performance.md) missed in comparisons |
| FR-014 | Passed [recut and denied changes](../../crates/verification/tests/recut.rs) and [earlier signed recut](../acceptance/us4.md) | Fresh hosted order recut pending |
| FR-015 | Passed delivery in the historical browser suite, [permissions](../../crates/verification/tests/permissions.rs) and [backup review](../../crates/verification/tests/backup.rs) | Plaintext private data requires controlled delivery |
| FR-016 | Passed [media limits](../../crates/package/tests/limits.rs), [proof limits](../../crates/verification/tests/proof_limits.rs) and [incomplete findings](../../tests/parity/review.test.ts) | Finite corpus |
| SC-001 | Historical pass on [disconnected laptop](../build/hour-48.md) on 15 December UTC | Separate [distribution check](../acceptance/distribution.md) still required |
| SC-002 | Historical [four campaign decisions](../acceptance/us1.md) | Only the matching brief passed for each WAV |
| SC-003 | Historical pass for [three distinct checks](../acceptance/us2.md) | Fresh hosted repetition pending |
| SC-004 | Partial [two-player and sample results](../acceptance/us4.md) | Two independent recut reviewers missing |
| SC-005 | Passed [57 named mutations](../acceptance/adversarial.tsv), [17 additional parity cases](../../tests/parity/review.test.ts) and malformed input tests | No false pass observed in this set |
| SC-006 | Historical [four PDF exports](../acceptance/us1.md) | Check decision, IDs, transaction and three payouts again on the final build |
| SC-007 | Pending [timed demonstration](../demo/rehearsal.md) and [video](../demo/video.md) | [No mainnet spend](budget.md). No mainnet cost projection |

A false pass, disclosure, duplicate settlement, partial credit, parser crash or missing required evidence blocks acceptance. Repeat affected checks after fixes and compare all hashes before changing this decision.
