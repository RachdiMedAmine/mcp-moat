# mcp-moat with the servers its policy packs are written for, except the browser (ADR 0022).
#
#   docker build -t mcp-moat .
#
# For another name, pass it as --build-arg IMAGE as well: `init` prints it in the client entry.

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base

# These two stages produce JavaScript only, so they run on the machine that builds, whatever the
# platform of the image.
FROM --platform=$BUILDPLATFORM base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src src
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM --platform=$BUILDPLATFORM base AS servers
WORKDIR /servers
COPY docker/servers/package.json docker/servers/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# The GitHub server's own image leaves out its license and those of its dependencies.
FROM scratch AS licenses
# v2.3.0
ADD https://github.com/github/github-mcp-server.git#c6b62954c062b3ad779f4e208716e09cb4a723e0 /

FROM base
# As process 1, tini passes on the signal of `docker stop`, which node would ignore there, and
# reaps processes that servers leave behind.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/github/github-mcp-server:v2.3.0@sha256:f8ee4dedc7d5c8cb32854ab91cc92a31c55a8a5510708cf8742e9f9427588ca6 \
  /server/github-mcp-server /usr/local/bin/
COPY --from=licenses /LICENSE /third-party-licenses.linux.md /usr/share/doc/github-mcp-server/
COPY --from=licenses /third-party /usr/share/doc/github-mcp-server/third-party
COPY --from=servers /servers /servers
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/dist /app/dist
COPY package.json LICENSE README.md /app/
COPY packs/*.yaml /app/packs/
RUN ln -s /app/dist/cli.js /usr/local/bin/mcp-moat && chmod +x /app/dist/cli.js

# MCP_MOAT_IMAGE makes `init` write configs and client entries that fit this image.
ARG IMAGE=mcp-moat
ENV PATH=/servers/node_modules/.bin:$PATH NODE_ENV=production MCP_MOAT_IMAGE=$IMAGE

# /moat stays owned by root. If only the config file is mounted into it, mcp-moat cannot write
# its pins and audit log and refuses to start, instead of losing them with the container.
WORKDIR /moat
USER node
ENTRYPOINT ["tini", "--", "mcp-moat"]
CMD ["--config", "moat.yaml"]
