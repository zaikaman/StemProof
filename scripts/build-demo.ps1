$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/.."
if ($env:VITE_RECEIPT_ORIGIN) { throw 'Unset VITE_RECEIPT_ORIGIN before packaging the offline demo.' }
./scripts/build.ps1
$notices = "target/notices-$([guid]::NewGuid())"
./scripts/licenses.ps1 -Destination $notices
[IO.Directory]::CreateDirectory("$PWD/demo") | Out-Null
# Dependency timestamps vary by machine and some predate the ZIP epoch.
# Keep paths, order and timestamps stable for independent checksum comparisons.
$stream = [IO.File]::Create("$PWD/demo/notices.zip")
try {
    $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $names = [string[]](Get-ChildItem -LiteralPath $notices -File -Name)
        [Array]::Sort($names, [StringComparer]::Ordinal)
        foreach ($name in $names) {
            $entry = $zip.CreateEntry($name)
            $entry.LastWriteTime = [DateTimeOffset]::new(1980, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $output = $entry.Open()
            try { $output.Write([IO.File]::ReadAllBytes("$PWD/$notices/$name")) }
            finally { $output.Dispose() }
        }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }
node scripts/package-demo.mjs
