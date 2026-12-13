import Link from 'next/link';
import { version } from '@/lib/project';
import { image, npmPackage, repo } from '@/lib/site';
import { Mark } from './logo';

const COLUMNS = [
  {
    title: 'Start',
    links: [
      ['Quick start', '/docs/quick-start'],
      ['Connect your client', '/docs/clients'],
      ['Policy packs', '/docs/packs'],
      ['Docker', '/docs/docker'],
    ],
  },
  {
    title: 'Understand',
    links: [
      ['The session rule', '/docs/session-rule'],
      ['What it cannot see', '/docs/threat-model'],
      ['Benchmark', '/benchmark'],
      ['Questions', '/docs/faq'],
    ],
  },
  {
    title: 'Project',
    links: [
      ['GitHub', repo],
      ['npm', npmPackage],
      ['Docker image', `https://${image}`],
      ['Design decisions', `${repo}/tree/main/docs/decisions`],
      ['Report a vulnerability', `${repo}/security`],
    ],
  },
] as const;

export function Footer() {
  return (
    <footer className="mt-auto">
      <Battlement />
      <div className="inverse">
        <div className="gutter grid gap-12 pt-12 pb-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="max-w-xs">
            <Mark className="h-12 w-auto" />
            <p className="mt-5 text-[0.9375rem] text-muted-foreground">
              Version {version}, a beta. Open source under Apache-2.0, built by{' '}
              <a className="underline underline-offset-4" href="https://github.com/RachdiMedAmine">
                Med Amine Rachdi
              </a>
              .
            </p>
          </div>
          {COLUMNS.map(({ title, links }) => (
            <nav key={title} aria-label={title}>
              <h2 className="font-semibold">{title}</h2>
              <ul className="mt-3 space-y-0.5">
                {links.map(([label, href]) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className="inline-block py-1.5 text-muted-foreground text-[0.9375rem] underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </div>
    </footer>
  );
}

/** The top edge of the footer: the wall from the logo, as wide as the page. */
export function Battlement({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`inverse -mb-px block h-7 w-full bg-transparent! text-background! ${className}`}
      aria-hidden="true"
    >
      <defs>
        <pattern id="merlons" width="76" height="28" patternUnits="userSpaceOnUse">
          <path d="M0 0h38v28H0z" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height="28" fill="url(#merlons)" />
    </svg>
  );
}
