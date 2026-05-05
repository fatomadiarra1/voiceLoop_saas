# =============================================================
# Dockerfile — Backend Express (apps/backend/Dockerfile)
# Multi-stage build pour image de production légère
# =============================================================
FROM node:20-alpine AS base
RUN apk add --no-cache libc6-compat curl
WORKDIR /app
RUN npm install -g pnpm

# ---- Dépendances ----
FROM base AS deps
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile

# ---- Build ----
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm prisma generate
RUN pnpm build

# ---- Production ----
FROM base AS runner
ENV NODE_ENV=production

# Créer un utilisateur non-root
RUN addgroup -g 1001 -S nodejs && adduser -S voiceloop -u 1001

COPY --from=builder --chown=voiceloop:nodejs /app/dist ./dist
COPY --from=builder --chown=voiceloop:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=voiceloop:nodejs /app/prisma ./prisma
COPY --from=builder --chown=voiceloop:nodejs /app/package.json ./package.json

RUN mkdir -p logs && chown voiceloop:nodejs logs

USER voiceloop

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:4000/health || exit 1

CMD ["node", "dist/app.js"]
