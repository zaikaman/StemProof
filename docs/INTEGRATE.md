# Integrate `stemproof-verify`

`@stemproof/verify` is distributed without npmjs as an immutable, checksum-verified GitHub Release tarball (`verify.tgz` + `SHA256SUMS`) with zero runtime dependencies, zero network requests, and no npm account or auth required for users. It embeds the offline Rust/WASM verifier and ships the `stemproof-verify` CLI binary (Node.js 22+).

The live Vercel mirror (`https://stemproof.vercel.app/integrations/verify.tgz` and `https://stemproof.vercel.app/integrations/SHA256SUMS`) is also available for quick trials. Release assets are verified by SHA-256 against `SHA256SUMS`; there is no Sigstore or GPG signature yet.

## Quick install and run

Pinned GitHub Release ([`v1.2.6`](https://github.com/zaikaman/StemProof/releases/tag/v1.2.6)):

```sh
npm install https://github.com/zaikaman/StemProof/releases/download/v1.2.6/verify.tgz
npx stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

No-install ephemeral run:

```sh
npx --package=https://github.com/zaikaman/StemProof/releases/download/v1.2.6/verify.tgz stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

Immediate Vercel mirror with SHA-256 check (verify before installing):

```sh
curl -fsSLO https://stemproof.vercel.app/integrations/verify.tgz
curl -fsSLO https://stemproof.vercel.app/integrations/SHA256SUMS
grep '  verify.tgz$' SHA256SUMS | sha256sum -c -
npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz
npx stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

Also supported: positional arguments (`stemproof-verify <wav> <brief.json> <policy.json> <validators.toml> [backup.stpf]`), `--backup <file.stpf>`, `--evidence-dir <dir>` (returns `MULTIPLE_BACKUPS_MATCH`, exit `2`, when two campaigns share identical stripped PCM), `--vector <name>`, and `--help`.

For a runnable 4-file agency drop-folder walkthrough (`master-15s.wav`, `bumper-6s.wav`, `wrong-campaign.wav`, `stripped-no-backup.wav`) against a bumper-only `stemproof/brief/2` brief, run `node scripts/demo-intake.mjs` or trigger [Intake Gate Demo](../.github/workflows/intake-demo.yml).

## GitHub Action gate

Copy this step into a workflow to block any PR or build when exit code is not `0`:

```yaml
- name: Verify audio delivery license
  run: |
    curl -fsSLO https://github.com/zaikaman/StemProof/releases/download/v1.2.6/verify.tgz
    curl -fsSLO https://github.com/zaikaman/StemProof/releases/download/v1.2.6/SHA256SUMS
    grep '  verify.tgz$' SHA256SUMS | sha256sum -c -
    npm install --no-save --ignore-scripts --no-audit --no-fund ./verify.tgz
    npx stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml --json
```

## Exit codes

| Exit | Verdict | Action |
| ---: | --- | --- |
| `0` | `pass` | Eligible for the supplied brief. Retain inputs and JSON report. |
| `1` | `fail` | Block delivery and inspect `findings[].reason` (for example `CAMPAIGN_MISMATCH`). |
| `2` | `unknown` | Hold delivery and supply missing evidence (for example `--backup file.stpf`). |
| `3` | error | Read stderr and fix arguments, flags, file access, or input size limits. |

## Trust note

Input deliveries must carry `.stpf` evidence originated by a StemProof checkout (or pass `--backup` / `--evidence-dir`); existing stock music libraries do not emit `.stpf` bundles, and files without evidence return exit `2` (`EVIDENCE_MISSING`). Supply `brief`, `policy`, and `validators` independently (never from the delivery itself), and pass means audio + signatures + campaign + settlement matched, not legal copyright ownership.
