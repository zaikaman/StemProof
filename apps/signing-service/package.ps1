$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/../.."
$files = @(
    'apps/workspace-service/src/authority.ts',
    'apps/workspace-service/src/profile.ts',
    'apps/workspace-service/src/trust.ts',
    'apps/workspace-service/src/signing-server.ts',
    'apps/workspace-service/certs/prod-ca-2021.crt',
    'packages/stellar/src/identity.ts',
    'packages/ui/src/managedTrust.ts',
    'packages/ui/src/reviewKit.ts',
    'fixtures/trust/validators.toml'
)
New-Item -ItemType Directory -Force .local | Out-Null
tar -czf .local/authority.tar.gz @files -C apps/signing-service package.json pnpm-lock.yaml Procfile
if ($LASTEXITCODE) { throw 'Signing source packaging failed' }
