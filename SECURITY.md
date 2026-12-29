# Reporting a security issue

Email [zaikaman123@gmail.com](mailto:zaikaman123@gmail.com) privately with the affected revision, impact and minimal reproduction using disposable accounts. Do not send secrets, private audio, signed links or client data. Keep details out of public issues and CI logs.

## Checks

Keep production view keys, wallet backups and private offers out of the repository, logs and exported client summaries. The bundled opening is deliberately public and scoped to the sample receipt. Experimental ERC-7984 transfers still expose participants. The Winter PLONK test witness is public and scoped to the demo. Independently approve the verification key, validator snapshot and policy before relying on a result.

Preserve evidence before the [collector deadlines](docs/operations/collector.md). Reconcile a pending payment by its original hash. A missing proof must block delivery even if a wallet shows a successful transaction. Keep the client brief separate from the submitted files.

See the [Soroban patch record](third-party/SOROBAN.md) for the upstream pins and removal checks. The prior affected versions remain in the advisory list to block accidental reintroduction during an outage.

Use cargo-audit 0.23.0 and Gitleaks 8.30.1 on PATH. The Windows [verification workflow](.github/workflows/verify.yml) pins their archives and SHA-256 digests. In PowerShell, add the installed tool directory with `$env:PATH = "$env:LOCALAPPDATA/StemProof/tools/bin;$env:PATH"` if needed.

- `node scripts/security.mjs --changes` checks tracked edits against HEAD. It also runs the two dependency audits. Include new files in the index before relying on a change scan.
- `node scripts/security.mjs --release` requires full Git history, a clean secret scan and successful advisories for pnpm and Cargo.lock. Secret scanner output stays private. Investigate matches locally with redaction. Revoke exposed credentials before cleanup.
- Transient advisory outages get two retries. An unavailable result warns in CI and blocks release. Missing tools, partial reports, secret detections and unresolved advisories fail verification. Offline replay makes no advisory requests.

Record new unresolved package versions in [open advisories](scripts/open-advisories.json) so a later outage cannot clear them. For a demonstrated false positive, [review records](scripts/audit-exceptions.json) require ecosystem, id, module, exact version, disposition `inapplicable`, scope, evidence, reason and expiry. Include a reproducible dependency or build trace. Never waive an affected package. Recheck with `cargo tree --locked --workspace -i NAME@VERSION` or `pnpm why -r NAME`.

## Workflow pins

Review the upstream release and diff. Resolve the selected tag with `gh api repos/OWNER/REPO/commits/TAG --jq .sha`. Confirm the 40-character commit in the upstream repository. Update the uses reference and tag comment in both workflows, including cache/restore. Verify downloaded tools separately against the release asset digest. Run verification before deploying the selected main revision.

## PLONK release boundary

Run `pnpm plonk:ci` to verify the public universal setup, deterministic circuit artifacts and optimized contract. Check the [key governance procedure](docs/operations/plonk.md) and compare the live registration with the policy. Both signing keys in the Testnet deployment belong to the same operator. Require separate custodians and independent security review before handling real value. Do not publish proving inputs or wallet secrets.
