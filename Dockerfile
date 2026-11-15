# SPDX-License-Identifier: Apache-2.0
FROM node:22.16.0-alpine@sha256:41e4389f3d988d2ed55392df4db1420ad048ae53324a8e2b7c6d19508288107e AS build
RUN npm install --global pnpm@11.25.0
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.base.json ./
COPY src src
COPY scripts/connector-client.mjs scripts/connector-client.mjs
COPY scripts/identity-client.mjs scripts/identity-client.mjs
COPY scripts/connector-check.mjs scripts/connector-check.mjs
COPY scripts/backup-file.mjs scripts/backup-file.mjs
COPY scripts/backup-crypto.mjs scripts/backup-crypto.mjs
COPY scripts/connector-migrate.mjs scripts/connector-migrate.mjs
RUN pnpm build && test ! -e apps
ENV NODE_ENV=production
ARG SOURCE_REVISION=unknown
ARG APP_VERSION=dev
LABEL org.opencontainers.image.revision=$SOURCE_REVISION org.opencontainers.image.version=$APP_VERSION
USER node
CMD ["node", "dist/server.js"]
