[CmdletBinding(DefaultParameterSetName='Preview')]
param(
    [Parameter(Mandatory,ParameterSetName='Preview')][switch]$DryRun,
    [Parameter(Mandatory,ParameterSetName='Apply')][switch]$Execute,
    [Parameter(ParameterSetName='Preview')][Parameter(Mandatory,ParameterSetName='Apply')][string]$Plan,
    [Parameter(Mandatory,ParameterSetName='Apply')][ValidatePattern('^[0-9a-f]{64}$')][string]$Approval,
    [Parameter(Mandatory,ParameterSetName='Apply')][ValidatePattern('^[a-zA-Z0-9_-]{1,40}$')][string]$SourceIdentity,
    [Parameter(Mandatory,ParameterSetName='Apply')][ValidatePattern('^[a-zA-Z0-9_-]{1,40}$')][string]$SecondIdentity,
    [Parameter(Mandatory,ParameterSetName='Prepare')][switch]$PrepareHistory
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Plan) { $Plan = (Resolve-Path -LiteralPath $Plan).Path }
$archive = '2b344bc74a249ac3324a8e5f7f05c99303451391'
$prior = node --input-type=module -e "import { V4_UNIFIED_WASM } from './packages/stellar/src/deployment.ts'; console.log(V4_UNIFIED_WASM)"
$target = '22819fa7df09f8fc12b19f9c1c1d77e799637188dd3000bdd7642bda97e3dbab'
$originalPath = $env:PATH
$originalTarget = $env:CARGO_TARGET_DIR
$offline = $env:CARGO_NET_OFFLINE
Push-Location "$PSScriptRoot/.."
try {
    $dir = (New-Item -ItemType Directory -Force target/fleet).FullName
    $history = "$dir/history"
    New-Item -ItemType Directory -Force $history | Out-Null
    git archive --format=tar --output="$dir/history.tar" $archive -- Cargo.lock Cargo.toml crates contracts/checkout fixtures/masters/a.wav fixtures/briefs/a.json fixtures/trust
    tar -xf "$dir/history.tar" -C $history
    if ($PrepareHistory) {
        cargo fetch --locked --manifest-path "$history/Cargo.toml" --target ((rustc -vV | Select-String '^host: ').Line.Substring(6))
        return
    }
    $env:CARGO_NET_OFFLINE = 'true'
    if ($IsWindows) { $env:PATH = "$env:LOCALAPPDATA\StemProof\tools\bin;$env:PATH" }
    if ((stellar --version | Out-String) -notmatch 'stellar 30\.0\.1\b') { throw 'Require Stellar CLI 30.0.1' }
    # Keep the default release artifact pinned to the historical checkout.
    # Rehearse the single frozen upgradeable v4 ABI by appending a standard
    # WebAssembly custom section to produce a distinct target code hash.
    $env:CARGO_TARGET_DIR = "$dir/wasm-build"
    $priorOut = 'target/fleet-prior'
    $nextOut = 'target/fleet-next'
    stellar contract build --locked --optimize --manifest-path contracts/arrangement/Cargo.toml --features plonk --meta "source_repo=github:zaikaman/StemProof" --out-dir $priorOut
    if ((Get-FileHash "$priorOut/stemproof_arrangement_checkout.wasm").Hash -ne $prior) { throw "Unreviewed WASM in $priorOut" }
    New-Item -ItemType Directory -Force $nextOut | Out-Null
    node --input-type=module -e "import { readFileSync, writeFileSync } from 'node:fs'; const prior = readFileSync(process.argv[1]); const name = Buffer.from('stemproof_upgrade_rev'), val = Buffer.from('v4-next'); const body = Buffer.concat([Buffer.from([name.length]), name, val]); writeFileSync(process.argv[2], Buffer.concat([prior, Buffer.from([0, body.length]), body]));" "$priorOut/stemproof_arrangement_checkout.wasm" "$nextOut/stemproof_arrangement_checkout.wasm"
    if ((Get-FileHash "$nextOut/stemproof_arrangement_checkout.wasm").Hash -ne $target) { throw "Unreviewed WASM in $nextOut" }
    $env:CARGO_TARGET_DIR = "$PWD/target"
    cargo build --locked --offline --manifest-path "$history/Cargo.toml" --target-dir "$dir/archive-build" -p stemproof-cli
    cargo build --locked --offline -p stemproof-cli
    $binary = cargo test --offline --locked -p stemproof-arrangement-checkout --lib --features plonk --no-run --message-format=json-render-diagnostics |
        ForEach-Object { ($_ | ConvertFrom-Json -Depth 64).executable } | Where-Object { $_ }
    if (@($binary).Count -ne 1) { throw 'Missing contract harness' }
    Copy-Item -LiteralPath $binary -Destination "$dir/contracts$([IO.Path]::GetExtension($binary))" -Force
    cargo test --locked --offline -p stemproof-verification --features fleet-rehearsal --test migration_continuity
    function Read-FleetHistory([string]$name) {
        $snapshot = Get-Content -LiteralPath "$dir/$name.json" -Raw | ConvertFrom-Json -Depth 80
        foreach ($row in $snapshot.ledger_entries) {
            $data = $row.entry.data.contract_data
            if ($data.key.vec -and $data.key.vec[0].symbol -cin 'Order','PqKey','ZkVk') {
                ConvertTo-Json -InputObject $row -Depth 80 -Compress
            }
        }
    }
    $before = @(Read-FleetHistory before | Sort-Object -CaseSensitive)
    $after = @(Read-FleetHistory after | Sort-Object -CaseSensitive)
    $orders = @($before -cmatch '"symbol":"Order"').Count
    $keys = @($before -cmatch '"symbol":"PqKey"').Count
    $vks = @($before -cmatch '"symbol":"ZkVk"').Count
    if ($orders -ne 3 -or $keys -ne 3 -or $vks -ne 3 -or (Compare-Object $before $after -CaseSensitive)) { throw 'Historical storage changed or rehearsal incomplete' }
    Write-Host "Disposable ledger preserved 100% of $orders orders, $keys PQ keys and $vks ZK verifying keys. Rollback, replay rejection and both dated CLI reports passed."
    if (!$Plan) {
        if (!$DryRun) { throw 'A Testnet plan is required for execution' }
        return
    }

    # Pin a private copy for all checks. A confirmation binds both the plan and
    # the precise XDR records observed during simulation.
    $file = "$dir/$((Get-FileHash -LiteralPath $Plan).Hash).plan.json"
    Copy-Item -LiteralPath $Plan -Destination $file -Force
    $spec = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    $snapshot = node scripts/fleet-snapshot.mjs $file before $prior $target
    $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
        [Text.Encoding]::UTF8.GetBytes((Get-FileHash $file).Hash + $snapshot))).ToLowerInvariant()
    $review = "$dir/$digest.json"
    if ($DryRun) {
        $snapshot | Set-Content -LiteralPath $review
        Write-Host "Testnet $($spec.root) schema 4 to 5. Review $review and plan before approving $digest"
        return
    }
    if (!$Execute -or $Approval -cne $digest -or !(Test-Path -LiteralPath $review) -or
        (Get-Content -LiteralPath $review -Raw).TrimEnd() -cne $snapshot) { throw 'Missing or stale dry-run approval' }
    if ((stellar keys address $SourceIdentity) -cne $spec.council[0] -or
        (stellar keys address $SecondIdentity) -cne $spec.council[1]) { throw 'Council identities differ' }
    $network = @('--rpc-url','https://soroban-testnet.stellar.org','--network-passphrase','Test SDF Network ; September 2015')
    $authorized = node scripts/fleet-snapshot.mjs $file before $prior $target $SecondIdentity $digest
    $signed = $authorized | stellar tx sign --sign-with-key $SourceIdentity @network
    $signed | stellar tx hash @network
    try {
        $signed | stellar tx send @network | Out-Null
    } catch {
        Write-Warning 'Submission failed or outcome unknown. Check the transaction before any further action.'
        $check = node scripts/fleet-snapshot.mjs $file before $prior $target
        if ($check -cne $snapshot) { throw 'Could not confirm original state. Stop writes.' }
        Write-Warning 'Original state still observed. Do not automatically resubmit.'
        throw
    }
    $readback = node scripts/fleet-snapshot.mjs $file after $prior $target
    $readback | Set-Content -LiteralPath "$dir/$digest.after.json"
    if ((ConvertTo-Json -InputObject ($readback | ConvertFrom-Json).records -Compress) -cne
        (ConvertTo-Json -InputObject ($snapshot | ConvertFrom-Json).records -Compress)) {
        throw 'Historical readback mismatch. Keep writes paused.'
    }
    Write-Host "Testnet schema 5 and historical storage verified for $($spec.root)"
} finally {
    $env:PATH = $originalPath
    $env:CARGO_TARGET_DIR = $originalTarget
    $env:CARGO_NET_OFFLINE = $offline
    Pop-Location
}
