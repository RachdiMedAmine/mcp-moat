// The config shown on the home page. test/website.test.ts loads it with mcp-moat's own loader.
export const EXAMPLE_POLICY = `session:
  trifecta: ask

servers:
  github:
    command: [npx, -y, some-github-server]
    env: [GITHUB_TOKEN]
    tools:
      issue_read: { labels: [untrusted] }
      get_file_contents: { labels: [private] }
      add_issue_comment:
        labels: [egress]
        to: { args: [owner/repo], trusted: [acme/internal] }
      delete_file: deny

  files:
    command: [npx, -y, some-file-server]
    tools:
      read_text_file:
        labels: [private]
        args: { path: '~/work/**' }

redaction:
  patterns: { acme-key: 'acme_[0-9a-f]{32}' }
`;
