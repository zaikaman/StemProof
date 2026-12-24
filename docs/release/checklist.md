# Local candidate • 15 December 2026

> Historical release snapshot for the 15 December candidate. Its blocked status and artifact hashes do not describe the current main branch. See the [current README](../../README.md) and [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for the product and reproducible checks.

**Release blocked.** Testnet 0.1.0 from main at ddc4c1d874074926a53cae6ba79c134fd678c34a with uncommitted Phase 7 changes. Built at 07:17:00 UTC. The base commit alone cannot reproduce the changes. Use the source manifest digest below to identify the build inputs. No frozen revision, public URL or submission exists.

## Local validation

- T268 restored and completed for the six local archives. Each contains the same 389 files under licenses, including the [distribution notes](../../THIRD_PARTY_NOTICES.md), font notices, Rust library notices, package inventory and source references. The site, verifier and offline editor have 55, 32 and 26 package entries respectively, including overlap. Every entry has a checked text. The only unresolved record in the wider 684-record inventory is HOT Wallet SDK 1.0.11, absent from all three emitted package lists.
- The T268 rebuild passed typechecking and archive checks. All 65 product hashes match the preceding tested candidate. The suite totals below refer to that earlier run. The packaging checks rejected a modified notice and a scratch inventory that included the unresolved SDK.

- [Clean source export](../acceptance/clean-build.md) and workspace passed all [322 cases](../acceptance/deterministic.tsv). The complete 65-asset deployment inventory matched across both roots. [GitHub workflow](../../.github/workflows/verify.yml) configured. Remote execution unverified.
- [Adversarial matrix](../acceptance/adversarial.md) regenerated identically. Both testnet purchases and the pre-signed recut verified. The 27 indexed files totaled 50,296,050 bytes. Contract hash and bindings matched. Startup and restart passed for the isolated Linux collector. [Hosted staging](../acceptance/staging.md) pending.
- [Demo and local handoff](../../specs/verify-music-licenses/quickstart.md#guided-demo) checked on loopback and from disk. Extracted all six ZIPs in separate directories and rehashed entries against their inner manifests. Tested the extracted CLI against both briefs in both directions, recut, stripped WAV with backup, damaged sample, borrowed receipt, missing file and missing trust. All ten exit codes matched.
- [Constitution](../../.specify/memory/constitution.md) review covered bounded decoding, separate findings, deterministic verification, independently supplied trust, explicit consent and fail-closed delivery. Shared Rust checks are reused in both runtimes. No contract or wire format change. No credential, spending or live acceptance step belongs to CI. Full acceptance remains open under the [requirements matrix](criteria.md).

## Remaining gates

1. Review [wallet advisories](../build/dependencies.md) against the bundled code.
2. Review [memory results](../acceptance/performance.md). Warm review and edit targets passed. Comparison and maximum-container renderer peaks exceeded 256 MiB.
3. Confirm independent roles and keys, reserve an order and obtain operator and hosting authorization. Check deployed headers, extension, [live purchase and recovery](../acceptance/live-pilot.md). Retain [testnet only](network.md). No mainnet quote, simulation or approval.
4. Freeze authorized inputs and source, rebuild and rerun deterministic and live checks, then verify the [hosted kit independently](../acceptance/distribution.md). Check both briefs against both WAVs and compare the four reports with the verifier decisions. Record fixes and retests. Rerun the quickstart against the final bytes. Recheck hashes and repeat affected distribution checks after changes.
5. Complete the [timed rehearsal](../demo/rehearsal.md), capture and approve the [video](../demo/video.md). Check [eligibility and publication gates](submission.md) before requesting separate publication and submission approvals.

## Local inventory

Candidate directory `dist/release-59112489-a875-4292-9711-2b517b93706e`. SHA256SUMS digest `4e4e381c9eaaa89fbc6e515e3909c3afcaa578279658c7d8d3803e73c0d54070`. This local inventory has no independent publisher attestation. Keep reviewer inputs separate. ZIPs include timestamped build metadata. Generate a fresh manifest for each build.

~~~text
874648a0949a6c66becf5dffa3273259ef3857bd81850c7c3c56c95ac422e818  build.json
917620c240f63dc7c527ac05f1c898b764f4ece6256720ec44978693e76b86da  deployment.json
46222486c6d4b92a28b431c2a862e8603fe11c51f83034011df21a4ba67bc924  source.sha256
7ab71a331eb417b45c25bacbc2a47a86cb6faa93f5743d6fc19d35a4a80ae16a  stemproof-0.1.0-ddc4c1d8-cli.zip
ac6838b6d777ddbeae5eadd0397f6e69e09e9c2d90027c1f2389109d8ec8b67f  stemproof-0.1.0-ddc4c1d8-contract.zip
484f04ec6c573ae71fe87fae01a92fe568f5b7cb1390ba6583dd08436d15d964  stemproof-0.1.0-ddc4c1d8-examples.zip
5eb87af2b609066ab58486776f55a19cd7a9737bad14bd1b819c344a5a43a4f1  stemproof-0.1.0-ddc4c1d8-inputs.zip
6100a1d3d0ab0f7fd08b7968faf288a17513165244e4e1af1ad911bc27c564f6  stemproof-0.1.0-ddc4c1d8-offline.zip
e734da8ed44034f2ad1ff0180b5fe2ed1bda7aa0ee0802ad7bc0ba09cf3813db  stemproof-0.1.0-ddc4c1d8-studio.zip
~~~
