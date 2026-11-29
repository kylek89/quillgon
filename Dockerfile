FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/agents/package.json packages/agents/
COPY packages/cli/package.json packages/cli/
COPY packages/cli/bin packages/cli/bin
COPY packages/server/package.json packages/server/
COPY apps/desktop/package.json apps/desktop/
COPY apps/site/package.json apps/site/
RUN pnpm install --frozen-lockfile
FROM base AS test
RUN apt-get update && apt-get install -y --no-install-recommends chromium poppler-utils espeak-ng \
    && rm -rf /var/lib/apt/lists/* \
    && chown node:node /app /app/apps/site /app/apps/desktop /app/node_modules /app/apps/desktop/node_modules
COPY --chown=node:node . .
ENV CHROME=/usr/bin/chromium
USER node
RUN pnpm build
CMD ["pnpm", "test"]

FROM base AS studio
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng && rm -rf /var/lib/apt/lists/*
COPY . .
RUN pnpm build
USER node
ENV QUILLGON_CONTAINER=1
EXPOSE 4317
CMD ["node", "--import", "tsx", "packages/cli/src/main.ts", "serve"]
