# Build stage
FROM node:22-slim AS builder

WORKDIR /app

# Install CA certificates and pnpm matching lockfile major version
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@11

# Copy package manifests and workspace policies first for optimal layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Install all dependencies (including TypeScript build toolchain)
RUN pnpm install --frozen-lockfile

# Copy TypeScript config and backend source
COPY tsconfig.json ./
COPY src ./src

# Compile TypeScript and rewrite @/ path aliases into dist/
RUN pnpm run build

# Production stage
FROM node:22-slim AS runner

WORKDIR /app

# Install system dependencies for OCR, scanned PDF rendering, and outbound TLS
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    tesseract-ocr \
    poppler-utils \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@11

# Copy package manifests and workspace policies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Install production dependencies only
RUN pnpm install --prod --frozen-lockfile \
    && pnpm store prune

# Copy compiled JavaScript and SQL migrations
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations

# Prepare writable runtime directories and run as non-root node user
RUN mkdir -p /app/logs /app/uploads /app/temp \
    && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
