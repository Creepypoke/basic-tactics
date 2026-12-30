# Тег закреплен по версии: Dependabot (package-ecosystem: docker) обновляет
# его автоматически; плавающий тег "1" он не трогает.
FROM oven/bun:1.5.0-alpine AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY . .
RUN bun run build

FROM oven/bun:1.5.0-alpine
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app && mkdir /data && chown app:app /data
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/server.ts ./server.ts
COPY --from=build --chown=app:app /app/index.html /app/stats.html ./
COPY --from=build --chown=app:app /app/src ./src
# Коммит сборки записывается в каждую сохранённую партию.
ARG APP_VERSION=unknown
# База партий. Чтобы она пережила деплой, на /data нужен именованный том.
ENV PORT=8080 DATA_DIR=/data APP_VERSION=$APP_VERSION
VOLUME /data
EXPOSE 8080
USER app
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["bun", "server.ts", "--production"]
