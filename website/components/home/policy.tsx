'use client';

import { motion, useInView } from 'motion/react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { EXAMPLE_POLICY } from '@/lib/example-policy';
import { cn } from '@/lib/utils';

const LINES = EXAMPLE_POLICY.trimEnd().split('\n');
const lineOf = (text: string) => LINES.findIndex((line) => line.includes(text));

const RULES = [
  {
    title: 'Label what each tool touches',
    text: 'Untrusted, private or egress. Every server shares one session, so a secret read through one cannot leave through another.',
    lines: [lineOf('issue_read'), lineOf('get_file_contents'), lineOf('[egress]')],
    href: '/docs/session-rule',
  },
  {
    title: 'Ask, refuse or only log',
    text: 'Choose what happens when all three labels meet: a question to you, a refusal, or a note in the log.',
    lines: [lineOf('trifecta')],
    href: '/docs/session-rule#the-three-modes',
  },
  {
    title: 'Trust places, not tools',
    text: 'A comment in a repository only your team can read goes through without a question.',
    lines: [lineOf('to: {')],
    href: '/docs/destinations',
  },
  {
    title: 'Limit what a call may contain',
    text: 'Paths are resolved before they are compared, so ~/work/../.ssh stays out of reach.',
    lines: [lineOf('args: { path')],
    href: '/docs/configuration#argument-rules',
  },
  {
    title: 'Hide what it does not need',
    text: 'Tools you deny, or never mention, do not reach the agent at all.',
    lines: [lineOf('delete_file')],
    href: '/docs/configuration#tools',
  },
  {
    title: 'Give one token to one server',
    text: 'The other servers never see it in their environment.',
    lines: [lineOf('env:')],
    href: '/docs/configuration#servers',
  },
  {
    title: 'Catch secrets in both directions',
    text: 'Keys in known formats are cut from results, and refused on the way out. Add your own formats.',
    lines: [lineOf('patterns')],
    href: '/docs/redaction',
  },
];

export function Policy() {
  const [active, setActive] = useState(0);
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, { amount: 0.5 });

  // Walks through the rules until the visitor picks one.
  useEffect(() => {
    if (touched || !visible) return;
    const timer = setTimeout(() => setActive((active + 1) % RULES.length), 3600);
    return () => clearTimeout(timer);
  }, [active, touched, visible]);

  const pick = (index: number) => {
    setTouched(true);
    setActive(index);
  };
  const lines = new Set(RULES[active]?.lines);

  return (
    <section className="gutter py-24 lg:py-32">
      <div className="max-w-2xl">
        <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">You decide, in one file.</h2>
        <p className="mt-5 text-lg text-muted-foreground leading-relaxed">
          There is no model guessing what looks suspicious. mcp-moat follows rules you can read, and
          starts you off with reviewed ones for files, GitHub, Notion and the browser.
        </p>
      </div>
      <div ref={ref} className="mt-14 grid gap-x-14 gap-y-10 lg:grid-cols-[5fr_7fr]">
        <ul className="min-h-[32rem] lg:min-h-0">
          {RULES.map(({ title, text, href }, index) => {
            const open = index === active;
            return (
              <li key={title} className="relative">
                {open && (
                  <motion.span
                    layoutId="rule"
                    className="absolute inset-y-0 left-0 w-0.5 bg-lantern"
                    transition={{ type: 'spring', stiffness: 320, damping: 34 }}
                  />
                )}
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => pick(index)}
                  className={cn(
                    'w-full cursor-pointer border-border border-l-2 py-2.5 pl-5 text-left font-semibold text-lg transition-colors',
                    open ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {title}
                </button>
                <motion.div
                  initial={false}
                  animate={{ height: open ? 'auto' : 0, opacity: open ? 1 : 0 }}
                  transition={{ duration: 0.28, ease: [0.3, 0, 0.2, 1] }}
                  className="overflow-hidden border-border border-l-2"
                  inert={!open}
                >
                  <p className="max-w-md pb-4 pl-5 text-muted-foreground leading-relaxed">
                    {text}{' '}
                    <Link
                      href={href}
                      className="whitespace-nowrap text-primary underline-offset-4 hover:underline"
                    >
                      How it works
                    </Link>
                  </p>
                </motion.div>
              </li>
            );
          })}
        </ul>
        <div className="min-w-0 self-start overflow-hidden rounded-xl border bg-panel">
          <p className="border-b px-5 py-3 font-mono text-muted-foreground text-sm">moat.yaml</p>
          <pre className="overflow-x-auto py-4 font-mono text-[0.8125rem] leading-[1.75rem] sm:text-sm">
            <code className="block w-max min-w-full">
              {LINES.map((line, index) => (
                <span
                  key={index}
                  className={cn(
                    'block border-transparent border-l-2 px-5 transition-colors duration-300',
                    lines.has(index) && 'border-lantern bg-lit/20',
                  )}
                >
                  <Yaml line={line} />
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}

/** Enough YAML highlighting for the file above: keys, strings and words. */
function Yaml({ line }: { line: string }) {
  if (line === '') return <>&nbsp;</>;
  return line
    .split(/('[^']*'|[\w/-]+(?=:)|[{}[\],:])/)
    .filter(Boolean)
    .map((part, index) => {
      const colour = /^'/.test(part)
        ? 'text-lantern'
        : /^[{}[\],:]$/.test(part)
          ? 'text-muted-foreground'
          : line.includes(`${part}:`) && part.trim() !== ''
            ? 'text-primary'
            : 'text-foreground';
      return (
        <span key={index} className={colour}>
          {part}
        </span>
      );
    });
}
