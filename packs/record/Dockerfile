# Lists the tools of the servers the packs are written for. To record them again, from the
# repository root:
#
#   docker build -t mcp-moat-packs packs/record
#   docker run --rm --network none mcp-moat-packs > packs/record/tools.json
#
# The servers run offline with made-up tokens: listing tools needs neither.
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /servers
ADD --checksum=sha256:c420926e6a59bf29b18eb80c36f0f48fafb733c3c008bb1d487c294f4d3c6fd7 \
  https://github.com/github/github-mcp-server/releases/download/v2.3.0/github-mcp-server_Linux_x86_64.tar.gz /tmp/
RUN tar -xzf /tmp/github-mcp-server_Linux_x86_64.tar.gz -C /usr/local/bin github-mcp-server \
  && npm install --ignore-scripts --no-audit --no-fund \
    @modelcontextprotocol/client@2.5.0 \
    @modelcontextprotocol/server-filesystem@2.4.3 \
    @notionhq/notion-mcp-server@2.6.2 \
    @playwright/mcp@0.0.87
COPY list.mjs .
ENTRYPOINT ["node", "list.mjs"]
