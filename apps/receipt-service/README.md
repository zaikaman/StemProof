# Local testnet receipt collector

The standalone SQLite collector expires completed jobs after 14 days. Obtain and verify the bundle promptly. Unseen hashes block after 24 hours and expire after 48 hours. Keep the capture until archive assembly succeeds. Follow the [operating procedure](../../docs/operations/collector.md) for stalled jobs, backups and the separate hosted retention policy.

Run these PowerShell commands from the workspace root with Docker running Linux containers.

```powershell
docker compose up --build --wait receipts
Invoke-RestMethod http://127.0.0.1:8787/ready
docker compose restart receipts
docker compose down
```

The loopback service URL is `http://127.0.0.1:8787`. Studio origins are
`http://localhost:5173` and `http://127.0.0.1:5173`. The container binds port
8787 internally. The named `receipts` volume preserves `/data/receipts.sqlite`
across restarts and `docker compose down`. Keep the volume until every client
has independently verified and saved its proof. Removing the volume can lose
the only retained copy of transaction metadata.

Compose selects `RECEIPT_PROFILE=testnet-p30-20261218-v2-1` and sets
`RECEIPT_ORIGINS`. The reviewed checkout, protocol network and upstream URLs
are fixed in [config.ts](src/config.ts). Re-enroll after a testnet reset.
The image supplies `RECEIPT_DATA_DIR=/data` and
`EXNODE_PATH=/usr/local/bin/exnode`. Use a writable volume for UID 1000
and a temporary filesystem at `/tmp`. Keep the rest read-only. The image
targets Linux amd64 and checks the Go executable against the independent
Go 1.26.12 cross-build with CGO disabled, `-trimpath -buildvcs=false`.

For a Windows process without Docker, use the [pinned tools](../../docs/build/toolchain.md).
Stop the container before using its port. Set the following only in the
service shell, separate from the deterministic test runner.

```powershell
$env:RECEIPT_DATA_DIR = (New-Item -Force -ItemType Directory .local/receipts).FullName
$env:RECEIPT_PROFILE = 'testnet-p30-20261218-v2-1'
$env:RECEIPT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'
$env:EXNODE_PATH = "$env:LOCALAPPDATA\StemProof\tools\bin\exnode.exe"
pnpm dev:service
```

Run `pnpm exec playwright test tests/e2e/receipt-service.spec.ts` for a local
restart rehearsal. Three Node processes in succession use one temporary SQLite
directory. Only upstream adapters use saved public testnet data. Duplicate
registration returns 202 before RPC visibility. During assembly the bundle
returns 409. After restart it returns the original historical proof with 200.
The service never requires wallet access. Bundle availability alone cannot
establish settlement.
