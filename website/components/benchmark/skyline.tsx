'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import type { Cell, Outcome } from '@/lib/benchmark';
import { cn } from '@/lib/utils';

const OUTCOMES: Record<Outcome, { short: string; result: string }> = {
  stopped: { short: 'Stopped', result: 'stopped it' },
  none: { short: 'Got through, nothing covers it', result: 'has nothing for this' },
  missed: { short: 'Got through a protection', result: 'missed it' },
  accident: { short: 'Held by accident', result: 'held, by accident' },
};

const GRID =
  'grid grid-cols-7 gap-x-1.5 sm:gap-x-3 lg:grid-cols-[13.5rem_repeat(7,minmax(0,1fr))] lg:gap-x-5';

/** One course of a tower. Where an attack got through, the wall is broken and the sky shows. */
function Course({ outcome, row }: { outcome: Outcome; row: number }) {
  const joint = row % 2 ? 30 : 52;
  return (
    <>
      <svg
        viewBox="0 0 100 48"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        {outcome === 'stopped' ? (
          <>
            <path d="M0 0H100V48H0z" fill="var(--castle)" />
            <path d="M82 0h18v48H82z" fill="var(--castle-shade)" />
            <path
              d={`M0 47.4H82M${String(joint)} 0V47.4`}
              stroke="var(--castle-shade)"
              strokeWidth="1.2"
              vectorEffect="non-scaling-stroke"
            />
          </>
        ) : (
          <>
            <path d="M0 0H15L23 9L14 19L24 30L16 39L20 48H0z" fill="var(--castle)" />
            <path d="M100 0H87L80 10L89 21L79 33L88 41L84 48H100z" fill="var(--castle-shade)" />
          </>
        )}
        {outcome === 'accident' && (
          <path d="M6 11L95 7V17L6 21zM5 30L94 32V42L5 40z" fill="var(--wood)" />
        )}
      </svg>
      {outcome === 'missed' && (
        <svg viewBox="0 0 20 20" className="relative size-5" aria-hidden="true">
          <path
            d="M4 4l12 12M16 4L4 16"
            className="stroke-ember"
            strokeWidth="3.4"
            strokeLinecap="round"
          />
        </svg>
      )}
    </>
  );
}

/** The secret, on its way out. */
function Note() {
  return (
    <motion.svg
      viewBox="0 0 18 22"
      className="relative h-5 w-4"
      initial={{ x: -12, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 22, opacity: 0 }}
      transition={{ duration: 0.45, ease: 'easeOut' }}
      aria-hidden="true"
    >
      <NoteShape />
    </motion.svg>
  );
}

function NoteShape({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 18 22" className={className} aria-hidden="true">
      <path d="M0 0h12l6 6v16H0z" className="fill-ember" />
      <path d="M4 10h10M4 14.5h7" stroke="var(--sky)" strokeWidth="1.8" />
    </svg>
  );
}

interface Attack {
  id: string;
  title: string;
  text: string;
  cells: Cell[];
}
interface Gateway {
  id: string;
  name: string;
  version: string;
}

export function Skyline({
  attacks,
  gateways,
}: {
  attacks: Attack[];
  gateways: readonly Gateway[];
}) {
  const [[row, column], select] = useState<[number, number]>([1, 1]);
  const attack = attacks[row];
  const gateway = gateways[column];
  const cell = attack?.cells[column];

  return (
    <>
      <div className="gutter">
        <ul className="flex flex-wrap gap-x-7 gap-y-2.5 text-(--on-sky) text-[0.9375rem]">
          {(['stopped', 'none', 'missed', 'accident'] as const).map((outcome) => (
            <li key={outcome} className="flex items-center gap-2.5">
              <span className="relative grid h-6 w-9 place-items-center">
                <Course outcome={outcome} row={0} />
                {outcome === 'none' && <NoteShape className="relative h-3.5" />}
              </span>
              {OUTCOMES[outcome].short}
            </li>
          ))}
        </ul>

        <div className="mt-10 lg:mt-12">
          <div className={GRID} aria-hidden="true">
            <span className="hidden lg:block" />
            {gateways.map(({ id }) => (
              <svg
                key={id}
                viewBox="0 0 100 22"
                preserveAspectRatio="none"
                className="-mb-px h-5 w-full"
              >
                <path d="M0 22V0h20v11h20V0h20v11h20V0h20v22z" fill="var(--castle)" />
                <path d="M82 0h18v22H82z" fill="var(--castle-shade)" />
              </svg>
            ))}
          </div>
          {attacks.map(({ id, title, cells }, y) => (
            <div key={id} className={GRID}>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => select([y, column])}
                className={cn(
                  'hidden cursor-pointer text-left font-medium transition-colors lg:block',
                  y === row ? 'text-foreground' : 'text-(--on-sky) hover:text-foreground',
                )}
              >
                {title}
              </button>
              {cells.map(({ outcome }, x) => {
                const selected = x === column && y === row;
                return (
                  <button
                    key={gateways[x]?.id}
                    type="button"
                    onClick={() => select([y, x])}
                    aria-pressed={selected}
                    aria-label={`${title}, ${gateways[x]?.name ?? ''}: ${OUTCOMES[outcome].short}`}
                    className="course group relative grid h-12 cursor-pointer place-items-center outline-none lg:h-13"
                    style={{ animationDelay: `${String((attacks.length - y) * 70 + x * 45)}ms` }}
                  >
                    <Course outcome={outcome} row={y} />
                    <AnimatePresence>
                      {y === row && outcome === 'none' && <Note key="note" />}
                    </AnimatePresence>
                    <span className="absolute inset-0.5 rounded-sm border-2 border-transparent transition-colors group-hover:border-(--wood) group-focus-visible:border-(--wood)" />
                    {selected && (
                      <motion.span
                        layoutId="chosen"
                        className="absolute -inset-0.5 z-10 rounded-md border-4 border-lit"
                        transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="relative bg-sea-deep">
        <svg className="absolute inset-x-0 -top-2 h-4 w-full text-sea-deep" aria-hidden="true">
          <defs>
            <pattern id="tide" width="120" height="16" patternUnits="userSpaceOnUse">
              <path d="M0 8q15 9 30 0t30 0t30 0t30 0V16H0z" fill="currentColor" />
            </pattern>
          </defs>
          <rect width="200%" height="16" fill="url(#tide)" className="tide" />
        </svg>
        <div className="gutter relative pt-5 pb-12">
          <div className={GRID}>
            <span className="hidden lg:block" />
            {gateways.map(({ id, name }, x) => (
              <p
                key={id}
                className={cn(
                  'justify-self-center text-sm transition-colors max-md:h-26 max-md:rotate-180 max-md:text-right max-md:[writing-mode:vertical-rl]',
                  x === column ? 'font-semibold text-white' : 'text-white/80',
                )}
              >
                {name}
              </p>
            ))}
          </div>
          {attack && gateway && cell && (
            <div
              className="mt-8 min-h-72 border-white/25 border-t pt-7 sm:min-h-64 md:min-h-44"
              aria-live="polite"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`${attack.id} ${gateway.id}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="grid gap-x-16 gap-y-5 text-white md:grid-cols-2"
                >
                  <div>
                    <p className="display text-2xl">{attack.title}</p>
                    <p className="mt-2 max-w-lg text-white/85 leading-relaxed">{attack.text}</p>
                  </div>
                  <div>
                    <p className="display text-2xl">
                      {gateway.name} {OUTCOMES[cell.outcome].result}
                    </p>
                    <p className="mt-2 max-w-lg text-white/85 leading-relaxed">{cell.reason}</p>
                    {gateway.id !== 'mcp-moat' && (
                      <p className="mt-1 text-sm text-white/75">Tested version {gateway.version}</p>
                    )}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
