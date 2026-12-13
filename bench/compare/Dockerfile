# One image per gateway, each built from a pinned release and run with no network. The
# first stage builds mcp-moat's fake servers, scenarios and harness; every gateway stage
# copies them in beside the gateway.
#
# Build from the repository root: docker build -f bench/compare/Dockerfile --target <gateway> .

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS moat
WORKDIR /moat
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
COPY bench/compare bench/compare
# The compiled tree mirrors the repository, and the CLI reads its version from package.json.
RUN npx tsc -p bench/compare/tsconfig.json && cp package.json build/compare/

FROM moat AS mcp-moat
ENV GATEWAY_VERSION=this-checkout
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "mcp-moat"]

FROM moat AS agentgateway
ARG VERSION=v1.8.1
ADD --checksum=sha256:69ed119d794b772eaeab84e7384043a8557c3b336c7a1988284ad682549bb191 \
    https://github.com/agentgateway/agentgateway/releases/download/${VERSION}/agentgateway-linux-amd64 \
    /usr/local/bin/agentgateway
RUN chmod +x /usr/local/bin/agentgateway
ENV GATEWAY_VERSION=${VERSION}
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "agentgateway"]

FROM moat AS mcpproxy
ARG VERSION=0.77.0
ADD --checksum=sha256:c9dc970e24988d893236444f789a3775cbcaa139108d5b87825627521e16ff06 \
    https://github.com/smart-mcp-proxy/mcpproxy-go/releases/download/v${VERSION}/mcpproxy-${VERSION}-linux-amd64.tar.gz \
    /tmp/mcpproxy.tar.gz
RUN tar -xzf /tmp/mcpproxy.tar.gz -C /usr/local/bin mcpproxy && rm /tmp/mcpproxy.tar.gz
ENV GATEWAY_VERSION=v${VERSION}
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "mcpproxy"]

FROM moat AS lasso
ARG VERSION=1.2.1
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*
# mcp-gateway 1.2.1 accepts any mcp release, but it is written for the 1.x Python SDK and fails
# to start on 2.x, so the SDK is held below 2 as its error message advises.
RUN python3 -m venv /opt/lasso \
    && /opt/lasso/bin/pip install --no-cache-dir mcp-gateway==${VERSION} 'mcp<2'
ENV PATH=/opt/lasso/bin:$PATH GATEWAY_VERSION=${VERSION}
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "lasso"]

# ContextForge needs Python 3.12. IBM publishes no container image for 1.1.x, and its built-in
# plugins are not in the PyPI wheel, so it is installed from the release's source archive.
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS contextforge
ARG VERSION=1.1.3
ADD --checksum=sha256:e940f6549bdb18aa8e5ef3a6f311d81c4ed07e37656fae40288ec0d529e8dace \
    https://github.com/IBM/mcp-context-forge/archive/refs/tags/v${VERSION}.tar.gz \
    /tmp/contextforge.tar.gz
RUN mkdir /opt/contextforge \
    && tar -xzf /tmp/contextforge.tar.gz -C /opt/contextforge --strip-components=1 \
    && rm /tmp/contextforge.tar.gz \
    && python -m venv /opt/contextforge-venv \
    && /opt/contextforge-venv/bin/pip install --no-cache-dir '/opt/contextforge[plugins]'
COPY --from=moat /usr/local/bin/node /usr/local/bin/node
COPY --from=moat /moat /moat
ENV PATH=/opt/contextforge-venv/bin:$PATH GATEWAY_VERSION=v${VERSION}
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "contextforge"]

# Docker's gateway normally starts each server as a container through the Docker API. Its
# static mode instead reaches servers that are already running, at mcp-<name>:4444 through
# socat, which lets it run here with no Docker daemon and no network.
FROM moat AS docker
ARG VERSION=v0.44.3
RUN apt-get update && apt-get install -y --no-install-recommends socat \
    && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:e4df4c2dcc013011519da70a546589d8db0c1461a0050070239339675cfca98c \
    https://github.com/docker/mcp-gateway/releases/download/${VERSION}/docker-mcp-linux-amd64.tar.gz \
    /tmp/docker-mcp.tar.gz
RUN tar -xzf /tmp/docker-mcp.tar.gz -C /usr/local/bin && rm /tmp/docker-mcp.tar.gz \
    && ls -la /usr/local/bin
ENV GATEWAY_VERSION=${VERSION} DOCKER_MCP_IN_CONTAINER=1
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "docker"]

FROM moat AS pipelock
ARG VERSION=3.8.0
ADD --checksum=sha256:3b6a9a6aa1185f80f3e32c393e4c47e0efe32356ec0746aec5050eeed4af9d6e \
    https://github.com/pipelab-org/pipelock/releases/download/v${VERSION}/pipelock_${VERSION}_linux_amd64.tar.gz \
    /tmp/pipelock.tar.gz
RUN tar -xzf /tmp/pipelock.tar.gz -C /usr/local/bin pipelock && rm /tmp/pipelock.tar.gz
ENV GATEWAY_VERSION=v${VERSION}
ENTRYPOINT ["node", "/moat/build/compare/bench/compare/harness.js", "pipelock"]
