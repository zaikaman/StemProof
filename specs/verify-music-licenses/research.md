# Phase 0 • StemProof design decisions

> Historical design research from 14 December 2026. Dependency and hosting details are not current; use the [v1 plan](plan.md) only for the original build sequence and the [Marketplace quickstart](../marketplace-platform/quickstart.md) for current commands.

2026-12-14 23:45+07:00 · [Feature](spec.md) · [Implementation plan](plan.md)

These decisions reflect source and registry checks. No checkout, proof collection, playback or device benchmark has run. The most consequential uncertainty is whether a real three-way purchase can be verified on a second machine within the build window.

## 1. What proves the musicians were paid?

**Decision.** Require a Protocol 30 invocation, its transaction set, ordered result evidence and committed events. Use these Apache-2.0 source revisions as review candidates. Pin by full commit and retain notices.

| Component | Revision | Responsibility |
|---|---|---|
| [externalize-core](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/crates/externalize-core/src/bundle.rs) | `a483d2d2365a2d2478cce02946b92d7c01d161b9` | Rust verification with `bundle` and `config` features, default features off |
| [exnode](https://github.com/Externalize-Labs/externalize-node/blob/7b575473f051f0f02d80ad35b0f68939426bd3b5/README.md) | `7b575473f051f0f02d80ad35b0f68939426bd3b5` | Untrusted Go collector using the selected network's archives and RPC |

**Rationale.** The [header verification fix](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/CHANGELOG.md) requires successor evidence. The [trust model](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/docs/trust-model.md) authenticates the ledger header through N and N+1. The [v2 format](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/docs/bundle-format.md) permits fewer claims than our product needs. The [ledger 65802222 fixture](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/crates/externalize-core/tests/fixtures/mainnet/bundle-65802222.json) has an invocation and successor transactions but omits N's transaction set. Use it to test upstream verification and require StemProof to withhold approval. Build the positive fixture from our checkout with `--txset`.

**Alternatives considered.** A transaction link or studio-signed receipt depends on the service. Reimplementing SCP verification would consume the build window. A classic memo-bound transaction would change on-chain grant enforcement, replay protection and fresh-account handling. Treat that as a separate redesign requiring a revised spec if the first gate fails.

## 2. Which network and identities are trusted?

**Decision.** Freeze reviewer-supplied dated profiles with validator thresholds, passphrase, checkout deployment and native asset IDs, contributor and editor keys. Independently confirm deployment, code hash, constructor and absence of upgrade paths before adding a checkout. Validate the policy separately from the client brief.

**Rationale.** The candidate [public profile](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/trust/public.toml) requires seven of ten organizations with their own thresholds. [Testnet](https://github.com/Externalize-Labs/externalize/blob/a483d2d2365a2d2478cce02946b92d7c01d161b9/trust/testnet.toml) uses two of three keys in a single organization. Review changes, date snapshots and isolate testnet reset epochs. A dated offline result cannot detect subsequent revocation, establish a current balance or establish copyright.

**Alternatives considered.** Embedding a trusted signer list or expected project inside the WAV lets the sender select the answer. Looking up keys at review time breaks offline use.

## 3. How can checkout fail safely?

**Decision.** Use the [Protocol 30 toolchain](https://developers.stellar.org/docs/networks/software-versions), a single payer-authorized Soroban call and fixed native [Stellar Asset Contract](https://developers.stellar.org/docs/tokens/stellar-asset-contract) transfers to ordinary G addresses. Store one immutable persistent marker per payer and order. Re-simulate for [archive restoration](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival). Check the authenticated [event shape](https://github.com/stellar/rs-soroban-env/blob/v30.0.1/soroban-env-host/src/builtin_contracts/stellar_asset_contract/event.rs) and [native asset name](https://github.com/stellar/rs-soroban-env/blob/v30.0.1/soroban-env-host/src/builtin_contracts/stellar_asset_contract/metadata.rs) against a live fixture.

**Rationale.** A persistent marker survives expiry of active storage. One failed transfer aborts the checkout. [CAP-73](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md) allows a qualifying native transfer to create a fresh account. Check the current minimum before the demo. Attempt a deliberately insufficient third transfer only in controlled tests.

**Alternatives considered.** A temporary order flag eventually disappears. A client lock cannot handle concurrent submissions. Escrow adds custody and withdrawal steps.

## 4. What does each person sign?

**Decision.** Use Ed25519 over typed SHA-256 digests. Each musician signs a preliminary quote in a distinct domain, then signs the full ordered purchase and their own slot after reviewing the readable terms. Public arguments contain salted commitments to private fields. Use the [wallet adapter](https://github.com/Creit-Tech/Stellar-Wallets-Kit/blob/maint/2.x/src/sdk/modules/varial.module.ts) for payer transaction signing only. Give musicians and the editor local purpose-specific keys with [Web Crypto wrapping](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/wrapKey). Recheck signatures with Rust and the [contract host](https://github.com/stellar/rs-soroban-sdk/blob/v30.0.0/soroban-sdk/src/crypto.rs).

**Arrangement constraint.** An editor declaration alone cannot distinguish a second original from a forbidden recut. Bind the exact initial recipe in all three salted commitments when any musician refuses recuts. Otherwise leave all three initial recipes null to support flexible arranging after checkout. This pre-release format decision must precede fixture generation.

**Rationale.** A fresh contributor can sign before receiving XLM. Signing an order digest protects against substituting another contributor or price. The producer exchanges fingerprints separately. Never collect wallet seeds.

**Alternatives considered.** Wallet-specific message prefixes complicate byte equality. ML-DSA-44 stays outside v1. Revisit only after measuring the full three-grant transaction and passing the required demo.

## 5. How does the receipt survive a lost connection?

**Decision.** Save the signed transaction locally and wait for a durable collection job acknowledgement for its hash before broadcasting. The online purchase now depends on a reachable collector. This closes the gap between sending and browser confirmation when the tab exits. Capture the envelope, result and transaction metadata immediately after confirmation. Use one Node service with SQLite to retry archive collection and an optional local recovery path from saved metadata. Its response is always untrusted.

**Rationale.** [exnode](https://github.com/Externalize-Labs/externalize-node/blob/7b575473f051f0f02d80ad35b0f68939426bd3b5/README.md) needs the successor checkpoint and recent RPC metadata for invocation assembly. Archives can lag by minutes. The [builder](https://github.com/Externalize-Labs/externalize-node/blob/7b575473f051f0f02d80ad35b0f68939426bd3b5/internal/bundle/bundle.go) distinguishes invocation and transaction claims. A missing invocation must leave a paid order waiting for evidence. If both the collector and local capture miss the metadata window, disclose the loss and keep payment disabled.

**Alternatives considered.** Browser polling alone stops when the tab closes. A queue cluster, hosted user accounts and cloud audio storage add little for one studio. A saved earlier purchase keeps the demo honest during archive lag.

## 6. How can two machines produce the same audio?

**Decision.** Implement integer PCM mixing and bounded [RIFF](https://learn.microsoft.com/en-us/windows/win32/xaudio2/resource-interchange-file-format--riff-) parsing in Rust. Share it between WASM and CLI. Store raw source bytes and receipt in a separate chunk after audio. Export a byte-identical sidecar payload and a fresh PCM-only listening file.

**Rationale.** [Browser decoding](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData) can resample. Preview the renderer's output through Web Audio. Compare PCM bytes before playback. At 30 seconds, three mono sources plus stereo master occupy 14,400,000 bytes.

**Alternatives considered.** A DAW project demands compatible plugins. A perceptual fingerprint cannot detect every changed sample. A sidecar alone is easy to separate from the master.

## 7. What runs after disconnecting?

**Decision.** Build one self-contained verifier HTML and a separate offline studio build for signing and recuts. Use inline classic JS, WASM bytes initialized in memory, local fonts, [pdf-lib](https://pdf-lib.js.org/) and a restrictive [content security policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src). Keep wallet, RPC and service modules out of both offline builds. Maintain a small native CLI for parity tests and early proof work.

**Rationale.** [Local file origins](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy) can block sibling fetches. A single file works without cache, install or server if the target browser passes the cold start test. Test a fresh [offline browser context](https://playwright.dev/docs/api/class-browsercontext#browser-context-set-offline) and a disconnected physical device.

**Alternatives considered.** A cached PWA assumes prior setup. A desktop shell adds packaging work. Keep the native verifier available for debugging, with a shared result schema and no duplicate verification code.

## Dependency review before release

Version candidates in [the plan](plan.md) came from installed tools, upstream manifests and package registries. Resolve exact transitive versions in lockfiles, review advisories and licenses, record upstream commit IDs and artifact checksums, and exercise the same fixtures after any change. These checks remain release work. Upstream code review here establishes interface feasibility only.
