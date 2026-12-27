# Linux amd64 only. The binary digest is checked against a separate cross-build.
FROM golang:1.26.12-alpine@sha256:d8fb4fff81351d1107e8cf6e1e542e556dcb78bb55e70631c65813e4a4e685dd AS collector
WORKDIR /src
ADD --checksum=sha256:c4973dffdfeb6d5d8beec422e943cb369160ce250f5dd4b6b9cc6daeb89ba38b https://codeload.github.com/Externalize-Labs/externalize-node/tar.gz/7b575473f051f0f02d80ad35b0f68939426bd3b5 /source.tar.gz
RUN tar xzf /source.tar.gz --strip-components=1 && go mod download && go mod verify
RUN --network=none CGO_ENABLED=0 go build -trimpath -buildvcs=false -o /exnode ./cmd/exnode && \
    echo '5edf58e46f59420819d81c8ae88da04164f3fddcf8c60359182efd487c5a8186  /exnode' | sha256sum -c -

FROM node:24.11.1-bookworm-slim@sha256:48abc13a19400ca3985071e287bd405a1d99306770eb81d61202fb6b65cf0b57 AS node
WORKDIR /app

FROM node AS dependencies
RUN npm install -g --ignore-scripts pnpm@10.22.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/receipt-service/package.json ./apps/receipt-service/
COPY packages/stellar/package.json ./packages/stellar/
# Only the public evidence decoder runs here. Drop the direct wallet importer
# from both copies while preserving all pinned package resolutions and hashes.
RUN --network=none sed -i '\|@creit[.]tech/stellar-wallets-kit|d' packages/stellar/package.json && \
    sed -i "\|^      '@creit[.]tech/stellar-wallets-kit':|,+2d" pnpm-lock.yaml
RUN pnpm --filter @stemproof/receipt-service... install --prod --ignore-scripts --frozen-lockfile

FROM node
COPY --from=collector /exnode /usr/local/bin/exnode
COPY --from=collector /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=dependencies /app/ /app/
COPY packages/stellar/src/reconstruct.ts packages/stellar/src/identity.ts packages/stellar/src/deployment.ts packages/stellar/src/
COPY packages/stellar/src/feePolicy.ts packages/stellar/src/errors.ts packages/stellar/src/
COPY packages/protocolLimits.ts packages/
COPY apps/receipt-service/src/ apps/receipt-service/src/
RUN install -d -m 0700 -o node -g node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 RECEIPT_DATA_DIR=/data EXNODE_PATH=/usr/local/bin/exnode
USER node
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:8787/ready').then(r=>process.exit(r.ok?0:1))"]
# Refuse a writable container layer masquerading as persistent storage.
CMD ["sh", "-ec", "grep -q ' /data ' /proc/self/mountinfo || { echo 'Mount the collector data volume at /data' >&2; exit 1; }; exec node apps/receipt-service/src/index.ts"]
