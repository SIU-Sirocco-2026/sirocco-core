FROM node:22.16.0-alpine@sha256:41e4389f3d988d2ed55392df4db1420ad048ae53324a8e2b7c6d19508288107e AS build
RUN npm install --global pnpm@11.25.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/package.json
RUN pnpm install --frozen-lockfile --filter @sirocco/core...
COPY packages/core packages/core
RUN pnpm --filter @sirocco/core build && test ! -e apps
ENV NODE_ENV=production
ARG SOURCE_REVISION=unknown
ARG APP_VERSION=dev
LABEL org.opencontainers.image.revision=$SOURCE_REVISION org.opencontainers.image.version=$APP_VERSION
USER node
CMD ["node", "packages/core/dist/server.js"]
