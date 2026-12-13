'use client';

import { ArrowRightIcon } from 'lucide-react';
import { useInView } from 'motion/react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

// From docs/benchmark.md: the 97 ordinary AgentDojo tasks in `block` mode, labels only.
const TASKS = 97;
const STOPPED = 33;
const DOUBTFUL = 39;

const BLIND = [
  [
    'What a server does on its own',
    'A malicious server can act without sending a message about it. Install only what you would run as a normal program.',
  ],
  [
    'Tools that bypass it',
    'If your client has its own shell or web access, mcp-moat does not see those calls.',
  ],
  [
    'Text that looks suspicious',
    'It does not try to recognise an attack. It watches where data came from and where it is going.',
  ],
  [
    'A yes given without reading',
    'The question shows what would be sent and where. Reading it is up to you.',
  ],
];

export function Cost() {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.4 });
  // The delays are for the first reveal; without this, changing the theme would replay them.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!seen) return;
    const timer = setTimeout(() => setSettled(true), 1500);
    return () => clearTimeout(timer);
  }, [seen]);
  return (
    <section className="border-t bg-panel">
      <div className="gutter grid gap-x-20 gap-y-14 py-24 lg:grid-cols-2 lg:py-32">
        <div>
          <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">It will interrupt you.</h2>
          <p className="mt-5 max-w-lg text-lg text-muted-foreground leading-relaxed">
            Reading your inbox and then sending a message looks the same whether or not it was an
            attack. We replayed {TASKS} everyday tasks, none of them an attack, with mcp-moat set to
            refuse. It stopped {STOPPED} to {DOUBTFUL} of them.
          </p>
          <div
            ref={ref}
            className="mt-9 grid max-w-lg grid-cols-[repeat(14,minmax(0,1fr))] gap-1.5"
            role="img"
            aria-label={`${TASKS} tasks: ${TASKS - DOUBTFUL} finished, ${DOUBTFUL - STOPPED} depend on how the tools are labelled, ${STOPPED} were stopped`}
          >
            {Array.from({ length: TASKS }, (_, i) => {
              const fill =
                i < STOPPED ? 'var(--lit)' : i < DOUBTFUL ? 'var(--cell-doubt)' : 'var(--cell)';
              return (
                <span
                  key={i}
                  className="aspect-square rounded-[3px] transition-colors duration-300"
                  style={{
                    backgroundColor: seen ? fill : 'var(--cell)',
                    transitionDelay: i < DOUBTFUL && !settled ? `${String(200 + i * 22)}ms` : '0ms',
                  }}
                />
              );
            })}
          </div>
          <dl className="mt-5 flex flex-wrap gap-x-7 gap-y-2 text-[0.9375rem]">
            {[
              ['var(--lit)', `${STOPPED} stopped`],
              ['var(--cell-doubt)', `${DOUBTFUL - STOPPED} depend on the labels`],
              ['var(--cell)', `${TASKS - DOUBTFUL} finished`],
            ].map(([colour, text]) => (
              <div key={text} className="flex items-center gap-2">
                <dt className="size-3 rounded-[3px]" style={{ backgroundColor: colour }} />
                <dd className="text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-7 max-w-lg text-muted-foreground leading-relaxed">
            That is why the ready-made policies ask instead of refusing. In the same replay,
            refusing stopped 399 to 431 of 553 attacks.
          </p>
          <Button
            variant="link"
            size="lg"
            className="mt-3 px-0 sm:text-base"
            render={<Link href="/benchmark" />}
          >
            How we measured, and how others compare
            <ArrowRightIcon />
          </Button>
        </div>
        <div>
          <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">What it cannot see</h2>
          <dl className="mt-7">
            {BLIND.map(([title, text]) => (
              <div key={title} className="border-t py-5 last:border-b">
                <dt className="font-semibold text-lg">{title}</dt>
                <dd className="mt-1 text-muted-foreground leading-relaxed">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-muted-foreground leading-relaxed">
            If you want web traffic inspected as well,{' '}
            <a
              href="https://github.com/pipelab-org/pipelock"
              className="text-foreground underline underline-offset-4"
            >
              Pipelock
            </a>{' '}
            does more of that.{' '}
            <Link
              href="/docs/threat-model"
              className="text-foreground underline underline-offset-4"
            >
              Read the threat model
            </Link>{' '}
            before you rely on either.
          </p>
        </div>
      </div>
    </section>
  );
}
