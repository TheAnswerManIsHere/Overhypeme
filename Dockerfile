# The one image Overhype.me runs from (docs/plans/PLAN_AWS_HOSTING.md).
# Two processes until increment 1 gives it start-time roles:
#   api: node --enable-source-maps artifacts/api-server/dist/index.mjs   (default)
#   web: node artifacts/overhype-me/server/serve.mjs
# Node 24 is what production runs today; Debian, because sharp and canvas load glibc binaries.
# The build stage is the full image, for its git.
FROM node:24-bookworm AS build
WORKDIR /app
COPY . .
# The version package.json pins, so the lockfile is read by the pnpm that wrote it.
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile
# The API build bakes in the commit it reads from .git.
RUN NODE_ENV=production pnpm --filter @workspace/api-server run build \
 && NODE_ENV=production PORT=26169 BASE_PATH=/ pnpm --filter @workspace/overhype-me run build \
 && rm -rf .git

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
CMD ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
