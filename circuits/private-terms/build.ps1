$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/../.."
try {
  $out = 'target/private-terms'
  New-Item -ItemType Directory -Force $out | Out-Null
  Copy-Item node_modules/circomlib/circuits/*.circom $out
  Copy-Item circuits/private-terms/compliance.circom $out
  $wasmDir = Join-Path (Resolve-Path $out) "compliance_js"
  if ((Test-Path $wasmDir) -and (Resolve-Path $wasmDir).Path -eq (Join-Path $PWD "target/private-terms/compliance_js")) {
    Remove-Item -LiteralPath $wasmDir -Recurse -Force
  }
  Push-Location $out
  try {
    node ../../node_modules/circom2/cli.js compliance.circom --r1cs --wasm
    if ($LASTEXITCODE) { throw 'Circom build failed' }
  } finally { Pop-Location }
  node circuits/private-terms/pin.mjs
  if ($LASTEXITCODE) { throw 'Circuit or key drift' }
  node --test circuits/private-terms/tests/compliance.test.ts
  if ($LASTEXITCODE) { throw 'Compliance constraint tests failed' }
} finally { Pop-Location }
