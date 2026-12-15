# Run from the extracted review kit with the separately authenticated trust directory.
[CmdletBinding()]
param(
    [string]$Trust = './trust',
    [string]$Verifier = './stemproof.exe',
    [string]$Masters = './masters'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$inputs = @('--brief', "$Trust/a.json", '--policy', "$Trust/policy.json",
            '--validators', "$Trust/validators.toml", '--json')
$records = foreach ($name in 'a','recut') {
    $path = Join-Path $Masters "$name.wav"
    $text = & $Verifier verify $path @inputs
    if ($LASTEXITCODE -ne 0) { throw "Review failed for $name. Inspect the verifier findings." }
    $report = $text | ConvertFrom-Json
    $groups = @($report.findings | Group-Object check)
    if ($report.schema -cne 'stemproof/review/1' -or $report.overall -cne 'pass' -or
        $groups.Count -ne 6 -or @($report.findings | Where-Object status -CNE 'pass').Count) {
        throw "Incomplete findings for $name"
    }
    # Both cleared files use the canonical PCM format with data starting at byte 44.
    $file = Get-Item -LiteralPath $path
    if ($file.Length -gt 40MB) { throw "Oversized file $name" }
    $wav = [IO.File]::ReadAllBytes($file.FullName)
    $length = [BitConverter]::ToUInt32($wav,40)
    $frames = if ($name -eq 'a') { 720000 } else { 288000 }
    if ([Text.Encoding]::ASCII.GetString($wav,36,4) -cne 'data' -or $length -ne 4 * $frames) {
        throw "Unexpected PCM layout in $name"
    }
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $sampleHash = [BitConverter]::ToString($hash.ComputeHash($wav,44,$length)).Replace('-','').ToLowerInvariant()
    } finally { $hash.Dispose() }
    [pscustomobject]@{
        file = "$name.wav"
        frames = $frames
        pcmSha256 = $sampleHash
        context = $report.context
        findings = @($report.findings | Select-Object check,target,status,reason)
    }
}
$a, $cut = $records
foreach ($field in 'orderDigest','txHash','ledger','purchasedAt') {
    if (!$a.context.$field -or $a.context.$field -cne $cut.context.$field) { throw "Different $field" }
}
foreach ($field in 'masterDigest','editionDigest') {
    if ($a.context.$field -ceq $cut.context.$field) { throw "Expected distinct $field" }
}
$records | ConvertTo-Json -Depth 8
