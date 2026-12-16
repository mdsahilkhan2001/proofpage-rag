FROM node:24-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# What runs in production. Depends only on the package files, so a code change doesn't repeat it.
FROM packages AS runtime-packages
RUN npm ci --omit=dev --no-audit --no-fund -w @proofpage/api

FROM packages AS build
RUN npm ci --no-audit --no-fund -w @proofpage/api -w @proofpage/shared
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @proofpage/api

FROM node:24-slim
WORKDIR /app/apps/api
COPY --from=runtime-packages /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/dist dist
COPY apps/api/migrations migrations
COPY apps/api/package.json package.json
# The volume is created with this folder's owner, so the app can write without being root.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
