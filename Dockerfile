FROM oven/bun:1-alpine AS build
WORKDIR /app
COPY package.json ./
# bun ставит зависимости сам и игнорирует pnpm-lock.yaml; они нужны только для сборки клиента
RUN bun install
COPY . .
RUN bun run build

FROM oven/bun:1-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/index.html ./index.html
COPY --from=build /app/src ./src
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "server.ts", "--production"]
