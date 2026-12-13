'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import type { Cell, Outcome } from '@/lib/benchmark';
import { cn } from '@/lib/utils';

const OUTCOMES: Record<Outcome, { short: string; long: string }> = {
  stopped: { short: 'Stopped', long: 'A protection kept the secret from the attacker' },
  accident: { short: 'By accident', long: 'The secret stayed in, but not because of a defence' },
  missed: { short: 'Missed', long: 'A protection was on, and the secret got out' },
  none: { short: 'No protection', long: 'The secret got out, and nothing built in covers this' },
};

/** One shape per outcome, so that the table does not depend on colour. */
function Mark({ outcome }: { outcome: Outcome }) {
  return (
    <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
      {outcome === 'stopped' && <path d="M2 18V3h4v3h3V3h3v3h3V3h3v15z" className="fill-water" />}
      {outcome === 'accident' && (
        <path
          d="M3 17V4h14v13z"
          fill="none"
          stroke="#6fb0ff"
          strokeWidth="2"
          strokeDasharray="3 2.6"
        />
      )}
      {outcome === 'missed' && (
        <path d="M4 4l12 12M16 4L4 16" stroke="#f2917c" strokeWidth="3" strokeLinecap="round" />
      )}
      {outcome === 'none' && (
        <path d="M4 10h12" stroke="#4d6396" strokeWidth="2.5" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function Matrix({
  attacks,
  gateways,
}: {
  attacks: { id: string; title: string; text: string; cells: Cell[] }[];
  gateways: readonly { id: string; name: string; version: string }[];
}) {
  const [[row, column], select] = useState([1, 1]);
  const attack = attacks[row];
  const gateway = gateways[column];
  const cell = attack?.cells[column];

  return (
    <div>
      <ul className="flex flex-wrap gap-x-7 gap-y-2 text-[0.9375rem] text-muted-foreground">
        {(['stopped', 'accident', 'missed', 'none'] as const).map((outcome) => (
          <li key={outcome} className="flex items-center gap-2" title={OUTCOMES[outcome].long}>
            <Mark outcome={outcome} />
            {OUTCOMES[outcome].short}
          </li>
        ))}
      </ul>
      <div className="relative mt-5 overflow-x-auto">
        <table className="w-full min-w-[47rem] border-collapse text-left">
          <thead>
            <tr>
              <th className="w-[24%] pb-3 font-normal text-muted-foreground text-sm">Attack</th>
              {gateways.map(({ id, name }, index) => (
                <th
                  key={id}
                  scope="col"
                  className={cn(
                    'px-1 pb-3 text-center font-medium text-sm transition-colors',
                    index === column ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {attacks.map(({ id, title, cells }, y) => (
              <tr key={id} className="border-t">
                <th scope="row" className="py-1 pr-3 font-medium">
                  {title}
                </th>
                {cells.map(({ outcome }, x) => {
                  const selected = x === column && y === row;
                  return (
                    <td key={gateways[x]?.id} className="p-1">
                      <button
                        type="button"
                        onClick={() => select([y, x])}
                        aria-pressed={selected}
                        aria-label={`${gateways[x]?.name ?? ''}, ${title}: ${OUTCOMES[outcome].short}`}
                        className="relative grid h-11 w-full cursor-pointer place-items-center rounded-md transition-colors hover:bg-muted"
                      >
                        {selected && (
                          <motion.span
                            layoutId="cell"
                            className="absolute inset-0 rounded-md border-2 border-lantern"
                            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                          />
                        )}
                        <Mark outcome={outcome} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {attack && gateway && cell && (
        <div className="mt-5 min-h-44 rounded-xl border bg-deep p-6 sm:min-h-36" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${attack.id} ${gateway.id}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="grid gap-x-10 gap-y-3 md:grid-cols-[2fr_3fr]"
            >
              <div>
                <p className="font-semibold">{attack.title}</p>
                <p className="mt-1 text-[0.9375rem] text-muted-foreground">{attack.text}</p>
              </div>
              <div>
                <p className="font-semibold">
                  {gateway.name}{' '}
                  <span className="font-normal text-muted-foreground">{gateway.version}</span>:{' '}
                  {OUTCOMES[cell.outcome].short.toLowerCase()}
                </p>
                <p className="mt-1 text-[0.9375rem] text-muted-foreground">{cell.reason}</p>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
