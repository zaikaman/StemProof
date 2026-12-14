# Windows x64 tools · 2026-12-15

Use PowerShell 7 from the root. Install Rust through rustup with the MSVC C++ linker and Windows SDK. rust-toolchain.toml selects 1.93.0. Checked Node 24.11.1, pnpm 10.22.0 and Go 1.26.12 windows/amd64. System Stellar 25.1.0 failed the initial check as expected. Keep these tools outside the checkout and prepend their directory for each shell.

~~~powershell
$tools = "$env:LOCALAPPDATA\StemProof\tools"
New-Item -Force -ItemType Directory "$tools\bin"
$env:PATH = "$tools\bin;$env:PATH"
~~~

Download the x86_64-pc-windows-msvc.tar.gz assets from the linked releases. Check Get-FileHash against the GitHub release asset SHA-256 before extraction. Copy only the named executables to bin. Verified archives and extracted binaries in that order.

- [Stellar 30.0.1](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1) 5511d1c40f733b936bb6cd61d9296c318581b2fffc534402d0be0aea3a2427e3, stellar.exe 2F44F55AC029E0CCF3100BAC8EE9388D60A1C47C11002A6D59C148EBD678B531
- [wasm-bindgen 0.2.130](https://github.com/wasm-bindgen/wasm-bindgen/releases/tag/0.2.130) 844d23f1b56097549b936dd2e0d561fadebc1e8c9e985d5068b6b919654104ad, wasm-bindgen.exe 7260BA9BE5CC80E09D72A61160BC52849327C3FB54B64B5ECDDF4CF9FB522B38

Build exnode from the exact upstream revision in a fresh tools directory. Stop on any command failure.

~~~powershell
$env:GOTOOLCHAIN = 'go1.26.12'
Push-Location $tools
git init exnode-src
Set-Location exnode-src
git fetch --depth 1 https://github.com/Externalize-Labs/externalize-node.git 7b575473f051f0f02d80ad35b0f68939426bd3b5
git checkout --detach FETCH_HEAD
go mod download
go mod verify
go build -trimpath -buildvcs=true -o ../bin/exnode.exe ./cmd/exnode
Get-FileHash ../bin/exnode.exe
Pop-Location
./scripts/check-tools.ps1
~~~

Module verification passed. Two local builds matched D71E8BC57DAFABA1B03349D65DBCF452444E27C06AB58F1AB71CAADE14978C10 (CGO disabled). This is a local reproducibility check. Go build metadata confirmed the clean revision. No upstream binary attestation assumed.
