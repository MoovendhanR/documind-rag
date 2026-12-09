# One image that serves both the API and the web app: the simplest way to host DocuMind
# on a single free service (Render, Railway, Fly.io). docker-compose uses the per-app Dockerfiles instead.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
ARG VITE_GOOGLE_CLIENT_ID=
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN npm run build -w @documind/api && npm run build -w @documind/web

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production WEB_DIST_DIR=/app/web
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm ci -w @documind/api --omit=dev && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist web
USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://localhost:${PORT:-4000}/health || exit 1
CMD ["node", "dist/server.js"]
