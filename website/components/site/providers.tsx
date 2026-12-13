'use client';

import { RootProvider } from 'fumadocs-ui/provider/next';
import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { basePath } from '@/lib/site';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <RootProvider
      theme={{ defaultTheme: 'dark', enableSystem: false, hotKey: false }}
      search={{
        // There is no server: the search index is a file, and searching happens in the browser.
        options: { type: 'static', api: `${basePath}/api/search` },
        links: [
          ['Quick start', '/docs/quick-start'],
          ['The session rule', '/docs/session-rule'],
          ['moat.yaml reference', '/docs/configuration'],
        ],
      }}
    >
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </RootProvider>
  );
}
