
FROM node:22-bookworm-slim

WORKDIR /app

# Install Prisma runtime dependencies
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    openssl ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Enable pnpm
RUN corepack enable

# Copy package files first for dependency caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

COPY core ./core

RUN pnpm install --frozen-lockfile

# Copy the rest of the application
COPY . .

# Compile TypeScript
RUN pnpm prepare:core && pnpm build

# Set production environment
ENV NODE_ENV=production
ENV PORT=5050

# Document the application port
EXPOSE 5050

# Run application as a non-root user
USER node

# Start the compiled Express application
CMD ["node", "dist/index.js"]
