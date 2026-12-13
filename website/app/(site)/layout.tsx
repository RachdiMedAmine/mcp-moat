import type { ReactNode } from 'react';
import { Footer } from '@/components/site/footer';
import { Header } from '@/components/site/header';

// These pages are always at night, whatever theme was chosen for the documentation.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="dark flex min-h-screen flex-col bg-background text-foreground [color-scheme:dark]">
      <Header />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
