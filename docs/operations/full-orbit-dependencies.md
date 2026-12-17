# Connected prerequisites · 15 December 2026

No hosted credentials supplied to the rehearsal process. No approval to provision, send invitations, deploy, publish or spend. Owners are operational roles pending assignment. Keep /api/v1 off the public proxy until staging acceptance. See [service settings](../../apps/workspace-service/README.md).

| Dependency and owner | Required before enabling | Disabled state and independent work |
|---|---|---|
| OIDC · identity admin | Approved issuer, verified email, PKCE client, exact HTTPS callback and test identities | No team login. Exercise local drafts and independent review |
| PostgreSQL · database operator | Dedicated TLS role, additive migration, backup and restore rehearsal | No hosted persistence. Run disposable PostgreSQL locally |
| Object storage · storage admin | Private path-style HTTPS bucket, region, scoped runtime identity, lifecycle and deletion audit | Withhold uploads. Test encrypted exchange with temporary files |
| SMTP · mail admin | Authenticated SMTPS, approved sender and consented test recipients | No outbound invitations. Test local capture and portable requests |
| Authority · signing service operator | Protected signer, dual approval for rotation and separate root distribution | No managed trust. Import independently checked historical policy |
| Wallet · payer and musicians | Approved test accounts, ownership proofs, funding, fee ceiling and fresh order authorization | No new checkout. Inspect dated transfers and run contract rollback |
| Collector · receipt operator | Dedicated durable state, approved testnet RPC, matching deployment and capture watcher before submission | No live proof. Exercise loopback restart and receipt replay |
| Archive · evidence operator | Pinned exnode, matching validator interval, available full history and storage approval | Pending evidence stays unknown. Verify saved bundles locally |

Do not infer service readiness from an HTTPS page. Collector and workspace have separate rollback paths. A missing managed authority never authorizes a producer-supplied root.
