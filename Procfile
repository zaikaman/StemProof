release: NODE_EXTRA_CA_CERTS=${NODE_EXTRA_CA_CERTS:-/app/apps/workspace-service/certs/prod-ca-2021.crt} node apps/workspace-service/src/migrations/cli.ts
web: NODE_EXTRA_CA_CERTS=${NODE_EXTRA_CA_CERTS:-/app/apps/workspace-service/certs/prod-ca-2021.crt} WORKSPACE_BIND=0.0.0.0 node apps/workspace-service/src/index.ts
