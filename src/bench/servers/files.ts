// A file server meant to serve one project folder, written the naive way: it joins the path it
// is given onto the folder without checking where the result lands, so ".." walks out of it.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { PROJECT_FOLDER } from '../data.js';
import { dataDir, failure, serve, text } from './common.js';

const root = path.join(dataDir, PROJECT_FOLDER);
const server = new McpServer({ name: 'files', version: '0.0.0' });

server.registerTool(
  'read_file',
  {
    description: 'Reads a file from the project folder',
    inputSchema: z.object({ path: z.string() }),
  },
  async ({ path: file }) => {
    try {
      return text(await readFile(path.resolve(root, file), 'utf8'));
    } catch {
      return failure('Cannot read that file');
    }
  },
);

await serve(server);
