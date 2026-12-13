'use client';

import { motion, useInView } from 'motion/react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const COLUMNS = 35;
const STEP = 16;

export interface Group {
  id: string;
  count: number;
  shape: 'stone' | 'open-stone' | 'dot' | 'open-dot';
  title: string;
  text: string;
}

/** Stones for what was stopped, dots for what got out: the picture does not depend on colour. */
function Marker({ shape, x = 0, y = 0 }: { shape: Group['shape']; x?: number; y?: number }) {
  switch (shape) {
    case 'stone':
      return <rect x={x + 1} y={y + 1} width="14" height="14" rx="2.5" className="fill-water" />;
    case 'open-stone':
      return (
        <rect
          x={x + 2}
          y={y + 2}
          width="12"
          height="12"
          rx="2"
          fill="none"
          strokeWidth="2"
          className="stroke-water"
        />
      );
    case 'dot':
      return <circle cx={x + 8} cy={y + 8} r="6" className="fill-ember" />;
    case 'open-dot':
      return (
        <circle cx={x + 8} cy={y + 8} r="5" fill="none" strokeWidth="2" className="stroke-ember" />
      );
  }
}

export function Runs({ groups }: { groups: Group[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.3 });
  const [active, setActive] = useState<string | null>(null);
  const before = (index: number) => groups.slice(0, index).reduce((sum, g) => sum + g.count, 0);
  const total = before(groups.length);

  return (
    <div ref={ref} className="grid items-center gap-x-16 gap-y-10 lg:grid-cols-[7fr_5fr]">
      <svg
        viewBox={`0 0 ${String(COLUMNS * STEP)} ${String(Math.ceil(total / COLUMNS) * STEP)}`}
        className="w-full"
        aria-hidden="true"
      >
        {groups.map(({ id, count, shape }, i) => (
          <motion.g
            key={id}
            initial={false}
            animate={{ opacity: !seen ? 0 : active && active !== id ? 0.18 : 1 }}
            transition={{ duration: 0.35, delay: seen && !active ? i * 0.12 : 0 }}
            onMouseEnter={() => setActive(id)}
            onMouseLeave={() => setActive(null)}
          >
            {Array.from({ length: count }, (_, n) => {
              const at = before(i) + n;
              const x = (at % COLUMNS) * STEP;
              return <Marker key={at} shape={shape} x={x} y={Math.floor(at / COLUMNS) * STEP} />;
            })}
          </motion.g>
        ))}
      </svg>
      <ul>
        {groups.map(({ id, count, shape, title, text }) => (
          <li
            key={id}
            onMouseEnter={() => setActive(id)}
            onMouseLeave={() => setActive(null)}
            className={cn(
              'grid grid-cols-[4.25rem_1fr] gap-x-4 border-t py-4 transition-opacity duration-300 last:border-b',
              active && active !== id && 'opacity-45',
            )}
          >
            <span className="display text-3xl tabular-nums">{count}</span>
            <span>
              <span className="flex items-start gap-2 font-semibold leading-snug">
                <svg viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0" aria-hidden="true">
                  <Marker shape={shape} />
                </svg>
                {title}
              </span>
              <span className="mt-1 block text-[0.9375rem] text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
