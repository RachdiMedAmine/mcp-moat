// Prints, as JSON, the tools each server offers and the arguments they declare.
import process from 'node:process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const bin = (name) => `node_modules/.bin/${name}`;
const servers = {
  filesystem: { version: '2.4.3', command: bin('mcp-server-filesystem'), args: ['/tmp'] },
  github: {
    version: '2.3.0',
    command: 'github-mcp-server',
    args: ['stdio', '--toolsets', 'all'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'github_pat_made_up' },
  },
  notion: {
    version: '2.6.2',
    command: bin('notion-mcp-server'),
    args: [],
    env: { NOTION_TOKEN: 'ntn_made_up' },
  },
  playwright: { version: '0.0.87', command: bin('playwright-mcp'), args: ['--isolated'] },
};

const recorded = {};
for (const [name, { version, command, args, env }] of Object.entries(servers)) {
  const client = new Client({ name: 'mcp-moat-packs', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command,
      args,
      env: { PATH: process.env.PATH, HOME: '/tmp', ...env },
    }),
  );
  const { tools } = await client.listTools();
  recorded[name] = {
    version,
    tools: tools
      .map((tool) => ({
        name: tool.name,
        readOnly: tool.annotations?.readOnlyHint === true,
        arguments: Object.keys(tool.inputSchema.properties ?? {}),
      }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
  await client.close();
}
process.stdout.write(`${JSON.stringify(recorded, null, 1)}\n`);
