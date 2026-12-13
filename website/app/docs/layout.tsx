import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import type { ReactNode } from 'react';
import { Logo } from '@/components/site/logo';
import { version } from '@/lib/project';
import { repo } from '@/lib/site';
import { source } from '@/lib/source';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      nav={{ title: <Logo className="h-7 w-auto" /> }}
      githubUrl={repo}
      sidebar={{
        defaultOpenLevel: 1,
        footer: <p className="text-fd-muted-foreground text-sm">Version {version}</p>,
      }}
    >
      {children}
    </DocsLayout>
  );
}
