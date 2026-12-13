'use client';

import { FullSearchTrigger, SearchTrigger } from 'fumadocs-ui/layouts/shared/slots/search-trigger';
import { MenuIcon, MoonIcon, SunIcon, XIcon } from 'lucide-react';
import { motion, useMotionValueEvent, useScroll } from 'motion/react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { GitHubIcon, Logo } from '@/components/site/logo';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { repo } from '@/lib/site';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/docs', label: 'Docs' },
  { href: '/benchmark', label: 'Benchmark' },
  { href: '/changelog', label: 'Changelog' },
];

export function Header() {
  const pathname = usePathname();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => setScrolled(y > 12));

  return (
    <header
      className={cn(
        'sticky top-0 z-40 border-b transition-colors duration-300',
        scrolled ? 'border-border' : 'border-transparent',
        // Pages that open with a sky include the header in it.
        /^\/(benchmark\/?)?$/.test(pathname) && !scrolled
          ? 'bg-sky [--border:color-mix(in_srgb,var(--on-sky)_30%,transparent)] [--muted-foreground:var(--on-sky)]'
          : 'bg-background',
      )}
    >
      <div className="gutter flex h-16 items-center gap-8">
        <Link href="/" className="rounded-sm outline-offset-4">
          <Logo className="h-8 w-auto" />
        </Link>
        <nav className="hidden items-center md:flex" aria-label="Main">
          {LINKS.map(({ href, label }) => {
            const active = pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative px-3.5 py-5 font-medium text-[0.9375rem] transition-colors',
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
                {active && (
                  <motion.span
                    layoutId="header-active"
                    className="absolute inset-x-3.5 bottom-0 h-0.5 bg-primary"
                  />
                )}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center max-sm:-mr-2.5 sm:gap-2">
          <FullSearchTrigger className="hidden w-56 text-muted-foreground rounded-md border-border bg-transparent lg:inline-flex" />
          <SearchTrigger className="size-9 lg:hidden" />
          <ThemeButton />
          <Button
            variant="ghost"
            size="icon-lg"
            render={<a href={repo} aria-label="mcp-moat on GitHub" />}
          >
            <GitHubIcon className="size-5" />
          </Button>
          <Dialog open={menu} onOpenChange={setMenu}>
            <DialogTrigger
              render={
                <Button variant="ghost" size="icon-lg" className="md:hidden" aria-label="Menu" />
              }
            >
              <MenuIcon className="size-5" />
            </DialogTrigger>
            <DialogPopup className="md:hidden" closeProps={{ children: <XIcon /> }}>
              <DialogTitle className="sr-only">Menu</DialogTitle>
              <nav className="flex flex-col px-6 pt-10 pb-8" aria-label="Main">
                {[...LINKS, { href: '/docs/quick-start', label: 'Quick start' }].map(
                  ({ href, label }) => (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMenu(false)}
                      className="display border-b py-4 text-2xl last:border-b-0"
                    >
                      {label}
                    </Link>
                  ),
                )}
              </nav>
            </DialogPopup>
          </Dialog>
        </div>
      </div>
    </header>
  );
}

function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label="Change between light and dark"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
    >
      <SunIcon className="hidden size-5 dark:block" />
      <MoonIcon className="size-5 dark:hidden" />
    </Button>
  );
}
