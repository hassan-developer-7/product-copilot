FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=copilot-deps,target=/root/.cache pnpm install --store-dir /root/.cache/pnpm --frozen-lockfile
COPY tsconfig.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN --mount=type=cache,id=copilot-deps,target=/root/.cache pnpm --filter @copilot/shared build
# Next compiles rewrite destinations into the production routes manifest.
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_STANDALONE=1 API_INTERNAL_URL=http://api:3001
RUN --mount=type=cache,id=copilot-deps,target=/root/.cache pnpm --filter web build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
