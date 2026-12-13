// Facts the site shows that live elsewhere in the repository, read at build time so that the two
// cannot drift apart.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const repositoryFile = (file: string) =>
  readFileSync(path.join(process.cwd(), '..', ...file.split('/')), 'utf8');

export const version = (JSON.parse(repositoryFile('package.json')) as { version: string }).version;

export const changelog = () => repositoryFile('CHANGELOG.md');
