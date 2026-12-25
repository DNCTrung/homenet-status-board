# Stage 1: Build client & server natively on host platform (fast multi-arch)
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm install --no-audit --no-fund

COPY server ./server
COPY client ./client

RUN npm run build

# Stage 2: Install pure-JS server production dependencies natively
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS prod-deps

WORKDIR /app

COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm install --omit=dev --workspace=server --include-workspace-root=false --no-audit --no-fund

# Stage 3: Minimal Linux runtime (amd64 & arm64 compatible)
FROM node:22-bookworm-slim AS runtime

LABEL org.opencontainers.image.source="https://github.com/DNCTrung/homenet-status-board"
LABEL org.opencontainers.image.description="HomeNet Pulse - Status board theo dõi tình trạng mạng gia đình 24/7"

RUN apt-get update && apt-get install -y --no-install-recommends \
    iputils-ping \
    arp-scan \
    iproute2 \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist
COPY package.json ./package.json
COPY server/package.json ./server/package.json

RUN mkdir -p /app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "--no-warnings", "server/dist/index.js"]
