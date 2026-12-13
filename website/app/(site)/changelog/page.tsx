import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Metadata } from 'next';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { changelog } from '@/lib/project';
import { repo } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Changelog',
  description: 'What changed in each version of mcp-moat.',
};

/** Turns "ADR 0012" into a link, and links to files in the repository into full addresses. */
function link(markdown: string): string {
  const folder = path.join(process.cwd(), '..', 'docs', 'decisions');
  const files = readdirSync(folder);
  return markdown
    .replace(/ADR (\d{4})/g, (text, number: string) => {
      const file = files.find((name) => name.startsWith(number));
      return file ? `[${text}](${repo}/blob/main/docs/decisions/${file})` : text;
    })
    .replace(/\]\((docs\/[^)]+)\)/g, `](${repo}/blob/main/$1)`);
}

export default function Changelog() {
  const versions = changelog()
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [heading = '', ...body] = section.split('\n');
      const [version = '', date] = heading.split(' - ');
      return { version, date, body: link(body.join('\n')) };
    });
  return (
    <div className="gutter pt-16 pb-28 lg:pt-24">
      <h1 className="display text-[clamp(2.25rem,4.4vw,3.75rem)]">Changelog</h1>
      {versions.map(({ version, date, body }) => (
        <article
          key={version}
          className="mt-16 grid gap-x-16 gap-y-6 border-t pt-10 lg:grid-cols-[16rem_1fr]"
        >
          <header className="lg:sticky lg:top-24 lg:self-start">
            <h2 className="display text-2xl">{version}</h2>
            {date && (
              <time dateTime={date} className="mt-1 block text-muted-foreground">
                {new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                })}
              </time>
            )}
          </header>
          <div className="prose max-w-2xl [&>h3:first-of-type]:mt-6">
            <Markdown remarkPlugins={[remarkGfm]}>{body}</Markdown>
          </div>
        </article>
      ))}
    </div>
  );
}
