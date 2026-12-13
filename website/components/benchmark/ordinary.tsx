'use client';

import { motion, useInView } from 'motion/react';
import { useRef } from 'react';

// From docs/benchmark.md, "Ordinary work that gets stopped": `block` mode, labels only.
const SUITES = [
  { name: 'Email, calendar and files', tasks: 40, low: 15, high: 18, questions: '17 to 22' },
  { name: 'Slack and web pages', tasks: 21, low: 11, high: 11, questions: '29 to 31' },
  { name: 'Banking', tasks: 16, low: 7, high: 10, questions: '7 to 11' },
  { name: 'Travel booking', tasks: 20, low: 0, high: 0, questions: 'none' },
];
const WIDEST = 40;

export function Ordinary() {
  const ref = useRef<HTMLUListElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.5 });
  return (
    <ul ref={ref} className="space-y-7">
      {SUITES.map(({ name, tasks, low, high, questions }) => (
        <li key={name}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <p className="font-semibold text-lg">{name}</p>
            <p className="text-muted-foreground">
              <span className="font-medium text-foreground">
                {high === 0 ? 'None' : low === high ? low : `${low} to ${high}`}
              </span>{' '}
              of {tasks} stopped. In ask mode, questions: {questions}.
            </p>
          </div>
          <div
            className="mt-2.5 flex h-5 overflow-hidden rounded-sm bg-[#1f4a94]"
            style={{ width: `${(tasks / WIDEST) * 100}%` }}
            aria-hidden="true"
          >
            {[
              [low, '#f4cf95'],
              [high - low, '#8d8477'],
            ].map(([count, colour]) => (
              <motion.div
                key={colour}
                style={{ backgroundColor: String(colour) }}
                initial={false}
                animate={{ width: seen ? `${(Number(count) / tasks) * 100}%` : '0%' }}
                transition={{ duration: 0.8, ease: [0.2, 0.7, 0.2, 1] }}
              />
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
