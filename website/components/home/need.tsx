'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { Switch } from '@/components/ui/switch';

const QUESTIONS = [
  {
    id: 'reads',
    question: 'Does it read things other people can write?',
    examples: 'Emails, issues, web pages, shared documents, chat messages',
  },
  {
    id: 'sees',
    question: 'Can it see anything private?',
    examples: 'Your files, private repositories, calendar, a company database',
  },
  {
    id: 'sends',
    question: 'Can it send or post anything?',
    examples: 'Comments, emails, messages, pull requests, opening a web address',
  },
] as const;

function verdict(reads: boolean, sees: boolean, sends: boolean) {
  const count = [reads, sees, sends].filter(Boolean).length;
  if (count === 3) {
    return {
      title: 'Yes. All three meet in your agent.',
      text: 'Anyone who can get text in front of it can try to make it send your data out. This is the case mcp-moat was made for.',
    };
  }
  if (count < 2) {
    return {
      title: 'No. You can close this page.',
      text: 'This kind of leak needs all three at once.',
    };
  }
  const missing = !reads
    ? 'Nobody else’s text reaches your agent, so nobody can give it orders.'
    : !sees
      ? 'There is nothing private for an attacker to take.'
      : 'Whatever it reads, your agent has no way to send it anywhere.';
  return {
    title: 'Not yet. You are one tool away.',
    text: `${missing} Come back when you connect a tool that changes that.`,
  };
}

export function Need() {
  const [on, setOn] = useState([true, true, false]);
  const { title, text } = verdict(on[0] ?? false, on[1] ?? false, on[2] ?? false);
  return (
    <section className="day">
      <div className="gutter grid gap-x-20 gap-y-12 py-20 lg:grid-cols-2 lg:py-28">
        <div>
          <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">Do you need it?</h2>
          <p className="mt-4 max-w-md text-lg text-muted-foreground">
            Think of the AI assistant you use, with everything it is connected to.
          </p>
          <ul className="mt-8">
            {QUESTIONS.map(({ id, question, examples }, index) => (
              <li key={id} className="border-t last:border-b">
                <label
                  htmlFor={id}
                  className="flex cursor-pointer items-center justify-between gap-6 py-5"
                >
                  <span>
                    <span className="block font-semibold text-lg leading-snug">{question}</span>
                    <span className="mt-1 block text-[0.9375rem] text-muted-foreground">
                      {examples}
                    </span>
                  </span>
                  <Switch
                    id={id}
                    checked={on[index] ?? false}
                    onCheckedChange={(checked) =>
                      setOn(on.map((value, i) => (i === index ? checked : value)))
                    }
                    className="[--thumb-size:--spacing(6)] sm:[--thumb-size:--spacing(6)]"
                  />
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col justify-between gap-10 rounded-xl bg-night p-7 text-ice sm:p-10">
          <div className="min-h-44" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={title + text}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <p className="display text-[clamp(1.75rem,2.6vw,2.375rem)]">{title}</p>
                <p className="mt-4 max-w-md text-[#a3b6db] text-lg leading-relaxed">{text}</p>
              </motion.div>
            </AnimatePresence>
          </div>
          <Towers on={on} />
        </div>
      </div>
    </section>
  );
}

/** The mark, with a window per answer. The water rises to the gate when all three are lit. */
function Towers({ on }: { on: boolean[] }) {
  const all = on.every(Boolean);
  return (
    <svg viewBox="0 0 480 200" className="w-full" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${30 + i * 150} 0)`}>
          <motion.g
            initial={false}
            animate={{ y: on[i] ? 0 : 26 }}
            transition={{ type: 'spring', stiffness: 130, damping: 16 }}
          >
            <path d="M0 200V20h24v18h24V20h24v18h24V20h24v180z" fill="#e8f0ff" />
            <path d="M96 20h24v180H96z" fill="#b5cbf2" />
            <motion.path
              d="M32 122V92a16 16 0 0 1 32 0v30z"
              initial={false}
              animate={{ fill: on[i] ? '#f4cf95' : '#12295c' }}
              transition={{ duration: 0.3 }}
            />
          </motion.g>
        </g>
      ))}
      <motion.g
        initial={false}
        animate={{ y: all ? -16 : 0 }}
        transition={{ type: 'spring', stiffness: 60, damping: 12 }}
      >
        <path
          d="M-40 172q30 10 60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0V260H-40z"
          fill="#6fb0ff"
        />
        <path
          d="M-40 188q30-9 60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0V260H-40z"
          fill="#2f6fd6"
        />
      </motion.g>
    </svg>
  );
}
