# Running the testnet collector

The procedure below describes standalone SQLite. Hosted PostgreSQL uses the same 24-hour unseen-hash cutoff and 48-hour cleanup for unobserved jobs. It keeps completed proofs until an operator applies the service retention policy. Retain private originals and backups only for the agreed period. Confirm independent offline recovery before disposal.

## Reading operational metrics

Group JSON samples by enrolled `network` and `epoch`. A missing field means no observation. Never attach request bodies, wallet identifiers, transaction hashes, keys or proof contents to these metrics.

| Signal | Operator action |
| --- | --- |
| `headLagMs`, `policyMarginLedgers`, `ttlMarginLedgers` | Check RPC freshness, policy expiry and the earliest verified ledger entry expiry before authorizing new work. Renew or re-enroll independently. |
| `queueDepth`, `pendingAgeMs`, `retentionMarginMs` | Depth includes archive work. Age and remaining time refer to the oldest uncaptured registration. Investigate before its 24-hour cutoff. The upstream RPC can lose metadata sooner. |
| `archiveLagLedgers`, `leaseConflicts`, `proofBytes` | Check archive progress, competing workers and storage headroom. Preserve the capture and reconcile the original job. |
| `registrationFailures`, `accessDenials`, `verificationErrors`, `feeDeviations` | Sum the events separately. Check admission, credentials, trust pins and the combined fee ceiling. A deviation records a captured fee above policy. It cannot undo settlement. |

## Standalone operation

Use the [Windows or Compose procedure](../../apps/receipt-service/README.md). Keep one writer per volume. Set RECEIPT_PROFILE to the independently reviewed epoch in [config.ts](../../apps/receipt-service/src/config.ts). Confirm passphrase, Protocol 30, native SAC, checkout, reset checkpoint and the pinned exnode build. Check both service and [studio identity](../../packages/stellar/src/identity.ts) before enabling a new profile. Never take upstream addresses from a request.

Terminate TLS at an approved reverse proxy. Expose only HTTPS and set RECEIPT_ORIGINS to the exact comma-separated studio origins without paths. Permit empty PUT registration and GET status/bundle plus preflight. Rate limit at the edge as well as the 120 requests per socket address per minute application limit. Reverse proxy clients may share a bucket. Do not forward credentials or log bodies. A 429 requires backoff.

Mount /data read-write for UID 1000, /tmp as temporary storage and keep the root read-only. Allow 20 MiB per bundle plus RPC captures (up to 18 MiB per response), indexes, WAL, snapshots and free space for checkpointing. Plan at least twice the estimated working data plus temporary collector files, monitor actual usage and stop registration before disk exhaustion. Back up SQLite consistently with its online backup API or while stopped. Check GET /ready for 200 after startup and restart. This tests the worker and storage. Separately check archive lag and oldest job.

RPC calls time out in 10 seconds. exnode has 60 seconds. Expired 180-second leases are reclaimable. Transient retries back off from 5 to 120 seconds, honoring longer retry hints. Investigate persistent stalls. Captured active jobs have no automatic expiry. Terminal contradictions require investigation. Completed jobs expire after 14 days. Unseen hashes block after 24 hours and expire at 48 hours. Obtain the verified evidence promptly.

On interruption reopen Orders and reconcile the original hash. Never rebroadcast from the service. With lost volume, restore a backup or register that same hash while RPC metadata is available. Otherwise use the private journal's saved result metadata and an archive bundle for that ledger and hash with `--txset`. Recheck the reconstructed purchase using the [offline historical purchase procedure](../../specs/verify-music-licenses/quickstart.md#offline-historical-purchase-check). Independently check the output. Missing metadata can make recovery impossible. Leave payment settled if confirmed, block delivery and preserve the attempt.
