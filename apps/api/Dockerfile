FROM node:24-bookworm-slim AS base
# Bootstrap HTTPS on slim using Node's bundled certificate authorities.
RUN --mount=type=cache,id=copilot-apt,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=copilot-lists,target=/var/lib/apt/lists,sharing=locked \
    node -p "require('node:tls').rootCertificates.join('\n')" > /tmp/ca.pem \
    && sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::https::CaInfo=/tmp/ca.pem update \
    && apt-get -o Acquire::https::CaInfo=/tmp/ca.pem install -y --no-install-recommends openssl ca-certificates \
    && rm /tmp/ca.pem
WORKDIR /app

FROM base AS build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=copilot-deps,target=/root/.cache pnpm install --store-dir /root/.cache/pnpm --frozen-lockfile
COPY tsconfig.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN --mount=type=cache,id=copilot-deps,target=/root/.cache pnpm --filter @copilot/shared build && pnpm db:generate && pnpm --filter api build

FROM base
ENV NODE_ENV=production API_HOST=0.0.0.0
# Keep the workspace links and Prisma CLI for migration deployment.
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared packages/shared
WORKDIR /app/apps/api
COPY --from=build /app/apps/api/node_modules node_modules
COPY --from=build /app/apps/api/dist dist
COPY --from=build /app/apps/api/prisma prisma
COPY --from=build /app/apps/api/prisma.config.ts ./
COPY --from=build /app/apps/api/src/environment.ts src/
USER node
EXPOSE 3001
CMD ["node", "dist/src/main.js"]
