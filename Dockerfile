# ==============================================================================
# Stage 1: Builder (Compile TypeScript -> dist/)
# ==============================================================================
FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies first for better layer caching
COPY package*.json ./
RUN npm ci

# Copy TypeScript configs and source layers
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY lib ./lib
COPY db ./db

RUN npm run build

# ==============================================================================
# Stage 2: Production Runner (Oracle 23ai Thin Mode — No Instant Client Needed)
# ==============================================================================
FROM node:20-alpine AS runner

# Ensure Asia/Jakarta (WIB) timezone is available for node-cron & Oracle sessions
RUN apk add --no-cache tzdata

ENV NODE_ENV=production
ENV TZ=Asia/Jakarta

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Run as non-root user
RUN chown -R node:node /app
USER node

EXPOSE 3000

CMD ["node", "dist/src/server.js"]
