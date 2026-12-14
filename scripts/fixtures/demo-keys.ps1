# Local testnet fixture identities only. Raw Ed25519 consent is separate from wallet auth.
[CmdletBinding()]
param([ValidateSet('init','sign')][string]$Action='init',
      [ValidateSet('drums','bass','keys','editor')][string]$Role,
      [ValidatePattern('^[a-f0-9]{64}$')][string]$Digest)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$dir="$env:LOCALAPPDATA/StemProof/phase2-20261215"
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Action -eq 'init') {
    New-Item -ItemType Directory -Force $dir | Out-Null
    foreach ($name in 'drums','bass','keys','editor') {
        $file="$dir/$name.dpapi"
        if (Test-Path $file) { throw "Already exists: $name" }
        $key=node -e "const k=require('crypto').generateKeyPairSync('ed25519'); console.log(JSON.stringify({priv:k.privateKey.export({format:'der',type:'pkcs8'}).toString('base64'),pub:k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')}))" | ConvertFrom-Json
        [IO.File]::WriteAllBytes($file,[Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($key.priv),$null,$scope))
        Set-Content "$dir/$name.pub" $key.pub
        Write-Output "$name $($key.pub)"
    }
} else {
    if (!$Role -or !$Digest) {throw 'Specify role and digest'}
    $raw=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes("$dir/$Role.dpapi"),$null,$scope)
    try {
        [Convert]::ToBase64String($raw) | node -e "const c=require('crypto');const key=c.createPrivateKey({key:Buffer.from(require('fs').readFileSync(0,'utf8').trim(),'base64'),format:'der',type:'pkcs8'});console.log(c.sign(null,Buffer.from(process.argv[1],'hex'),key).toString('hex'))" $Digest
    } finally { [Array]::Clear($raw) }
}
