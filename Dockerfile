# One image for every part of the platform. What a container does is chosen by its command.
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && NEXT_TELEMETRY_DISABLED=1 pnpm --filter @app/web build
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
