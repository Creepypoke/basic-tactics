FROM oven/bun:1-alpine AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# версия pnpm закреплена в packageManager; bun в образе нужен для сборки
RUN bun add -g pnpm@12.29.0 && pnpm install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1-alpine
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/server.ts ./server.ts
COPY --from=build --chown=app:app /app/index.html ./index.html
COPY --from=build --chown=app:app /app/src ./src
ENV PORT=8080
EXPOSE 8080
USER app
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["bun", "server.ts", "--production"]
