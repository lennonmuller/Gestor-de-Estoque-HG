FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* bun.lock* ./
RUN npm install

COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/sumos.db

COPY package.json package-lock.json* bun.lock* ./
RUN npm install --omit=dev && npm install tsx

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/src/domain ./src/domain
COPY --from=builder /app/vite.config.ts ./vite.config.ts

RUN mkdir -p /app/data/backups && chown -R node:node /app
USER node

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
