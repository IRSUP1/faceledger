# Build from the REPOSITORY ROOT (docker-compose does this):  docker build -f server/Dockerfile .
# Stage 1 builds the installable web app from the shared app code; stage 2 is the server that hosts it.
FROM node:22-alpine AS web
WORKDIR /src
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --no-audit --no-fund
COPY desktop/src desktop/src
COPY web web
RUN rm -rf desktop/src/renderer/vendor && cd web && node build.js

FROM node:22-alpine
ENV NODE_ENV=production DATA_DIR=/data PORT=8080 WEB_DIR=/app/web
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server/src ./src
COPY server/public ./public
COPY --from=web /src/web/dist ./web
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
