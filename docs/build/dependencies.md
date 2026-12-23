# Dependency review · 2026-12-15

- [Externalize Core](https://github.com/Externalize-Labs/externalize/tree/a483d2d2365a2d2478cce02946b92d7c01d161b9) requires Rust 1.88 or newer. Select bundle and config only. These pull JSON, hex and TOML. Exclude archive and report. Requires stellar-xdr 30 std/base64, ed25519-dalek 3 without defaults and sha2 0.11. Require independent policy and N transaction set even if upstream accepts a partial bundle.
- [exnode](https://github.com/Externalize-Labs/externalize-node/tree/7b575473f051f0f02d80ad35b0f68939426bd3b5) is an untrusted external collector. Go metadata and verified go.sum resolve go-stellar-sdk 0.9.0, go-xdr dc590f17552a, compress 1.20.2 and pkg/errors 0.9.1. No embedded collector in browser code.
- Both upstream projects declare Apache-2.0. Ship the license, retained copyright and applicable upstream NOTICE text with distributions, mark modifications and collect transitive license texts before packaging. Preserve MIT and BSD attribution and conditions. No redistribution performed here.
- RustSec database 9af89d8dc6de67777f9d58b78106c8add835ea2b reviewed against direct candidates. govulncheck v1.11.0 binary scan flagged 24 standard library vulnerabilities with Go 1.26.2. Block that binary from network use. Repeat scans, rebuild both targets, run tamper and parity fixtures and review wallet behavior on dependency changes. Deployment requires a fresh review.

Compatibility change on 2026-12-15. Selected Go 1.26.12 via GOTOOLCHAIN for the same exnode revision because the highest required fix was net/http in 1.26.12. Two builds matched. Repeated govulncheck -mode binary reported no vulnerabilities. Keep the host installation unchanged. RustSec direct advisory fixed ranges include dalek >=2 and sha2 >=0.9.8. A full release audit remains required.

## JavaScript resolution · 2026-12-23

StemProof loads Varial (Freighter), xBull, Lobstr, Hana and Albedo individually in `packages/stellar/src/wallet.ts`. The pnpm workspace excludes dependencies specific to the unused HOT, Ledger and WalletConnect adapters in wallet kit 2.8.0. This removes Reown's Zod 3.22.4, the Solana and NEAR dependency trees and deprecated Ledger packages. The workspace service retains Zod 4.6.7. Review these exclusions before enabling another adapter or importing the kit's full module list.

Version-specific overrides update Axios for the Stellar SDK, semver for Freighter, minimatch for Stryker and qs for typed-rest-client. Recheck these when updating their parents.

pnpm resolves peers within each workspace package (`resolvePeersFromWorkspaceRoot: false`). The wallet kit's Twind packages can omit their optional TypeScript 4 peer. The root compiler stays at TypeScript 7.0.2. To verify peer compatibility after dependency changes, run `pnpm install --lockfile-only --fix-lockfile --strict-peer-dependencies` and review the lockfile diff.

Verify with `pnpm install --frozen-lockfile`, `pnpm audit`, `pnpm typecheck`, `pnpm build`, `pnpm test:signing` and `pnpm exec stryker run --dryRunOnly`. The audit reported zero findings with no exceptions. Rehearse signing with a real wallet before release.
