# Staging • pending

> Historical staging note. It records local collector checks only and does not establish current hosted deployment status. Verify any live environment independently before release.

The local Linux amd64 image passed /ready on startup and after restart with an isolated volume and no egress. A separate [recovery test](../../tests/e2e/receipt-service.spec.ts) exercises a historical job across restarts. Neither establishes hosted operation.

No hosting destination or deployment authorization supplied. No provider resources changed. Before T279 closes, record both HTTPS origins, installed image and static hashes, actual header checks, authorized wallet connection, durable job before and after restart, locally verified proof and downloaded kit hash. Follow [deployment](../operations/deployment.md).
