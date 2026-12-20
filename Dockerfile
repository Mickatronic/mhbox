FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public

ENV PORT=3000
EXPOSE 3000

# Base de données : PostgreSQL via DATABASE_URL (voir docker-compose.yml).
# Les migrations (server/migrations/) sont appliquées automatiquement au démarrage.
CMD ["node", "server/index.js"]
