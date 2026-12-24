# Connected prerequisites

No hosted credentials are supplied to deterministic tests. Owners are operational roles pending assignment. See [service settings](../../apps/workspace-service/README.md) and [.env.example](../../.env.example).

| Dependency and owner | Required before enabling | Disabled state and independent work |
|---|---|---|
| Stellar wallet | Testnet wallet with message signing. A browser-local session wallet or an external wallet can sign messages and transactions. | Local drafts and independent review remain available |
| PostgreSQL, database operator | Dedicated TLS role, additive migration, backup and restore rehearsal | No hosted persistence. Run disposable PostgreSQL locally |
| Object storage, storage admin | Private path-style HTTPS bucket, region, scoped runtime identity, lifecycle and deletion audit | Withhold uploads. Test encrypted exchange with temporary files |
| Workspace service, service operator | Approved base and arrangement profiles, exact HTTPS origin, database and bucket, `REVIEW_SIGNING_SEED` for signed decisions | User-local work, wallet-bound offline verification and historical replay remain available. No hosted enrollment or authority service is required |
| Wallet, payer and musicians | Approved test accounts, ownership confirmations, funding, fee ceiling and fresh order authorization | No new checkout. Inspect dated transfers and run contract rollback |
| Collector, receipt operator | Dedicated durable state, approved testnet RPC, matching deployment and capture watcher before submission | No live proof. Exercise loopback restart and receipt replay |
| Archive, evidence operator | Pinned exnode, matching validator interval, available full history and storage approval | Pending evidence stays unknown. Verify saved bundles locally |

Do not infer service readiness from an HTTPS page. Collector and workspace have separate rollback paths. Wallet-bound recognition does not require a hosted authority, and a missing service never authorizes a producer-supplied root.
