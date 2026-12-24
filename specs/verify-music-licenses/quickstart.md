# PowerShell build and offline verification

This guide covers the v1 verification foundation. The current Marketplace, Studio, Dashboard and client review flow is documented in the [Marketplace rehearsal](../marketplace-platform/quickstart.md). For product overview and setup requirements, see the root [README](../../README.md#how-to-run).

Run commands from a clean checkout on `main`. Use PowerShell 7. Do not load a production database URL or live wallet secrets for the deterministic checks.

## Install and build

Install the pinned tools listed in [toolchain setup](../../docs/build/toolchain.md). Fetch dependencies and build the product from the repository root:

```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm bindings
pnpm typecheck
pnpm build
```

The build produces the CLI at `dist/stemproof.exe`, browser bindings in `generated/`, and standalone verifier and offline Studio files under `dist/product/offline/`. The build runs the fixture, policy assembly and distribution checks. See [scripts/build.ps1](../../scripts/build.ps1) for the exact gates.

## Deterministic checks

Run all configured deterministic suites without live Stellar credentials:

```powershell
pnpm test
pnpm demo -Check -Port 5307
```

For focused checks, use `pnpm test:cargo`, `pnpm test:signing`, `pnpm test:replay`, `pnpm test:service`, or `pnpm test:browser`. The full test command is defined in the root [package.json](../../package.json) and [scripts/test.ps1](../../scripts/test.ps1). Do not use the live Testnet rehearsal as part of a deterministic run.

## Offline historical purchase check

These checked-in files replay historical Testnet evidence. They do not submit a transaction. Build first, then run from the repository root:

```powershell
$trust = @('--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml')
$briefA = @('--brief', 'fixtures/briefs/a.json')

& ./dist/stemproof.exe verify fixtures/masters/a.wav @trust @briefA --json
$codeA = $LASTEXITCODE
& ./dist/stemproof.exe verify fixtures/masters/b.wav @trust @briefA --json
$codeB = $LASTEXITCODE
& ./dist/stemproof.exe verify fixtures/masters/stripped.wav --backup fixtures/masters/a.stpf @trust @briefA --json
$codeStripped = $LASTEXITCODE

[pscustomobject]@{ MasterA = $codeA; MasterB = $codeB; StrippedWithBackup = $codeStripped }
```

Expected exit codes are `0`, `1`, and `0`: Master A matches brief A, Master B has a campaign contradiction, and the stripped WAV passes when supplied its matching evidence backup. Change only the brief to `fixtures/briefs/b.json`; the campaign result for the two masters reverses while their settlement evidence remains historical and unchanged. CLI exit codes are documented in the root [README](../../README.md#verify-a-delivery-from-powershell).

For browser review, open `dist/product/offline/verifier.html` from a fresh browser profile. Load the WAV, brief, policy and validator files from separately obtained sources for a real client handoff. Checked-in trust files are only for this controlled exercise. A pass applies only to the supplied audio, brief, policy and validator data.

## Guided demo

Run `pnpm demo` from the repository root. The local demo replays the historical pair and checks fixture hashes. It makes no Stellar payment. For the current connected product rehearsal, use the [Marketplace quickstart](../marketplace-platform/quickstart.md); its fresh live purchase command spends Testnet XLM and must be run only with dedicated test accounts.

## Historical v1 design records

The v1 [implementation plan](plan.md), [specification](spec.md), [data model](data-model.md) and [research notes](research.md) preserve the original foundation and dated acceptance gates. They are historical design records, not current product status. Current release and test evidence is linked from the root [README](../../README.md) and [release documentation](../../docs/release/).
