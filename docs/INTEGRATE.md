# Integrate `stemproof-verify`

`@stemproof/verify` is distributed without npmjs as an immutable, checksum-verified GitHub Release tarball (`verify.tgz` + `SHA256SUMS`) with zero runtime dependencies, zero network requests, and no npm account or auth required for users. It embeds the offline Rust/WASM verifier and ships the `stemproof-verify` CLI binary (Node.js 22+).

The live Vercel mirror (`https://stemproof.vercel.app/integrations/verify.tgz` and `https://stemproof.vercel.app/integrations/SHA256SUMS`) is also available for quick trials. Release assets are verified by SHA-256 against `SHA256SUMS`; there is no Sigstore or GPG signature yet.

## Quick install and run

Pinned GitHub Release ([`v1.1.0`](https://github.com/zaikaman/StemProof/releases/tag/v1.1.0)):

```sh
npm install https://github.com/zaikaman/StemProof/releases/download/v1.1.0/verify.tgz
npx stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

No-install ephemeral run:

```sh
npx --package=https://github.com/zaikaman/StemProof/releases/download/v1.1.0/verify.tgz stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

Immediate Vercel mirror with SHA-256 check (verify before installing):

```sh
curl -fsSLO https://stemproof.vercel.app/integrations/verify.tgz
curl -fsSLO https://stemproof.vercel.app/integrations/SHA256SUMS
grep '  verify.tgz$' SHA256SUMS | sha256sum -c -
npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz
npx stemproof-verify delivery.wav --brief winter.json --policy policy.json --validators validators.toml
```

Also supported: positional arguments (`stemproof-verify <wav> <brief.json> <policy.json> <validators.toml> [backup.stpf]`), `--backup <file.stpf>`, `--vector <name>`, and `--help`.

## GitHub Action gate

Copy this step into a workflow to block any PR or build when exit code is not `0`:

```yaml
- name: Verify audio delivery license
  run: |
    curl -fsSLO https://github.com/zaikaman/StemProof/releases/download/v1.1.0/verify.tgz
    curl -fsSLO https://github.com/zaikaman/StemProof/releases/download/v1.1.0/SHA256SUMS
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

Supply `brief`, `policy`, and `validators` independently (never from the delivery itself), and pass means audio + signatures + campaign + settlement matched, not legal copyright ownership.
