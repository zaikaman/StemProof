# Implementation plan — Full Orbit

**Branch** `main` · [Specification](spec.md) · [Tasks](tasks.md) · [Rehearsal](quickstart.md)

## Existing system and design

Use the [v1 architecture and pinned toolchain](../verify-music-licenses/plan.md), [data model](../verify-music-licenses/data-model.md) and [research](../verify-music-licenses/research.md). Preserve the Rust CLI/WASM, Soroban checkout, receipt collector, React/TypeScript Studio and verifier, shared UI and standalone HTML. Extend the [workspace service](../../apps/workspace-service/README.md) with Node 24, PostgreSQL, Stellar wallet authentication and private object storage. Its existing titles, invitations and encrypted transfers are a starting point. Connected project sync and managed trust require separate evidence.

Keep local drafts local until explicit migration. Preserve client-side encryption. Keep signing, transfer, authentication, wallet and trust authority separate. See [handoff boundaries](contracts/connected.md). Reuse the existing renderer and v1 evidence. No format change is assumed.

## Sequence and judging tradeoffs

| Target in December | Increment | Gain, risk and judge check |
|---|---|---|
| 14–16 | Setup, foundation, US1, US2, US3 | Working product and innovation. Protect the disconnected A/B proof before changing trust. Compare both policy paths and unlock a real signing key. |
| 17–19 | US4 | Market fit. Limit cross-account exposure. Demonstrate two devices, a revised quote and revoked access. |
| 20–22 | US5 | Working product and code quality. Reconcile a lost response and inspect three actual transfers. |
| 23–24 | US6 and repeat US1 | Innovation. Check a protected delivery and an independent offline recut without leaking stems. |
| 25–26 | US7 and release preparation | Market fit and code quality. Capture independent trials, accessible UI and clean setup. |
| 27–28 | Freeze, test and rehearse | Protect the working product tiebreaker. Check links, contract, README, disclosures and optional recording. Reserve Dec 29 for contingency. |

The [task list](tasks.md) maps the original prompt phases to independently testable increments. Use separate release gates for local replay, connected staging and approved live testnet proof. External dependencies must never block the offline rehearsal. Follow the repository branch, skill and authorization rules.

## Constitution and verification

Apply [all five principles](../../.specify/memory/constitution.md). Define contracts before integration. Add deterministic success, boundary and rejection tests before behavior changes. Preserve independent audio and payment reproduction, pinned dependencies and atomic recovery. Keep names, agreements and keys off-chain. Avoid a second authentication stack. No exceptions proposed.

For each increment record impact, checks run, unavailable dependencies and actual outcomes. Follow [validation commands](quickstart.md). This planning change has no executable product behavior. Validate Spec Kit discovery, task syntax, dependency references and document links. Implementation and production validation remain open.
