FROM node:24.14.1-bookworm-slim AS dependencies

WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --include=dev
COPY backend/prisma/schema.prisma ./prisma/schema.prisma
RUN npx prisma generate --schema=prisma/schema.prisma && npm prune --omit=dev

FROM node:24.14.1-bookworm-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node backend/package.json ./package.json
COPY --chown=node:node backend/src ./src
COPY --chown=node:node backend/scripts/booking-v3-rehearsal-safety.js ./scripts/booking-v3-rehearsal-safety.js
COPY --chown=node:node backend/scripts/booking-v3-demo-safety.js ./scripts/booking-v3-demo-safety.js
COPY --chown=node:node backend/certs/supabase-ca.crt ./certs/supabase-ca.crt
COPY --chown=node:node backend/certs/supabase-singapore-ca.crt ./certs/supabase-singapore-ca.crt

USER node
EXPOSE 3000
CMD ["npm", "start"]
