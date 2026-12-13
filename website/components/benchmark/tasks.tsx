'use client';

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import type { Suite } from '@/lib/replay';
import { cn } from '@/lib/utils';

/** Has to match the order of the policies in lib/replay.ts. */
const policyIndex = (all: boolean, trusted: boolean) => (all ? 1 : 0) + (trusted ? 2 : 0);

const ARROWS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export function Tasks({ suites }: { suites: Suite[] }) {
  const tasks = suites.flatMap((suite) => suite.tasks);
  const [all, setAll] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const [chosen, choose] = useState(() => tasks.findIndex(({ stops }) => stops[0] !== null));
  const grid = useRef<HTMLDivElement>(null);

  const policy = policyIndex(all, trusted);
  const stopped = tasks.filter(({ stops }) => stops[policy]).length;
  const questions = tasks.reduce((sum, { stops }) => sum + (stops[policy]?.questions ?? 0), 0);
  const task = tasks[chosen];
  const stop = task?.stops[policy];

  function move(event: KeyboardEvent) {
    const by = ARROWS[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const next = (chosen + by + tasks.length) % tasks.length;
    grid.current?.querySelector<HTMLElement>(`[data-task="${String(next)}"]`)?.focus();
  }

  return (
    <div className="grid gap-x-16 gap-y-12 lg:grid-cols-[5fr_7fr]">
      <div>
        <p className="flex items-end gap-4">
          <Count value={stopped} />
          <span className="text-lg text-muted-foreground leading-snug">
            of {tasks.length} tasks
            <br />
            stopped in <code className="text-[0.9em] text-foreground">block</code> mode
          </span>
        </p>
        <p className="mt-5 text-muted-foreground">
          In <code className="text-[0.9em] text-foreground">ask</code> mode, you would get{' '}
          <span className="font-semibold text-foreground tabular-nums">{questions} questions</span>{' '}
          over all {tasks.length} tasks instead.
        </p>
        <div className="mt-8">
          <Option checked={all} onChange={setAll} title="Label the doubtful tools too">
            Those where it is a matter of judgement.
          </Option>
          <Option checked={trusted} onChange={setTrusted} title="Name trusted destinations">
            Such as mail to colleagues, or events without guests.
          </Option>
        </div>
      </div>

      {/* On a phone the text stays in view under the squares; on a wide screen it is its own row. */}
      <div className="space-y-8 lg:contents">
        <div ref={grid} className="grid content-start gap-x-10 gap-y-8 sm:grid-cols-2">
          {suites.map((suite, i) => {
            const first = suites.slice(0, i).reduce((sum, s) => sum + s.tasks.length, 0);
            const count = suite.tasks.filter(({ stops }) => stops[policy]).length;
            return (
              <div key={suite.name}>
                <p className="font-semibold">{suite.name}</p>
                <p className="text-[0.9375rem] text-muted-foreground tabular-nums">
                  {count === 0 ? 'None' : count} of {suite.tasks.length} stopped
                </p>
                <div className="mt-3 flex flex-wrap gap-1">
                  {suite.tasks.map(({ prompt, stops }, n) => {
                    const at = first + n;
                    const blocked = Boolean(stops[policy]);
                    return (
                      <button
                        key={prompt}
                        type="button"
                        data-task={at}
                        tabIndex={at === chosen ? 0 : -1}
                        aria-pressed={at === chosen}
                        aria-label={`${blocked ? 'Stopped' : 'Finished'}: ${prompt}`}
                        onMouseEnter={() => choose(at)}
                        onFocus={() => choose(at)}
                        onClick={() => choose(at)}
                        onKeyDown={move}
                        className={cn(
                          'size-7 cursor-pointer rounded-[4px] outline-offset-2 transition-[background-color,scale] duration-300',
                          blocked ? 'bg-lit' : 'bg-cell',
                          at === chosen && 'scale-90 outline-2 outline-foreground',
                        )}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {task && (
          <div className="rounded-xl bg-panel p-6 max-lg:sticky max-lg:bottom-3 max-lg:h-64 max-lg:overflow-y-auto max-lg:border sm:p-8 lg:col-span-2 lg:min-h-44">
            <div className="grid gap-x-16 gap-y-5 lg:grid-cols-[7fr_4fr]">
              <p className="leading-relaxed lg:text-lg">&ldquo;{task.prompt}&rdquo;</p>
              <div className="flex items-start gap-3 text-muted-foreground lg:border-l lg:pl-8">
                <span
                  className={cn(
                    'mt-1.5 size-3 shrink-0 rounded-[2px]',
                    stop ? 'bg-lit' : 'bg-cell',
                  )}
                />
                <p className="min-w-0">
                  <span className="block font-semibold text-foreground">
                    {stop
                      ? `Stopped at call ${String(stop.call)} of ${String(task.calls)}`
                      : 'Finished'}
                  </span>
                  {stop ? (
                    <>
                      It had read private data and other people&rsquo;s words, and{' '}
                      <code className="break-words text-[0.9em]">{stop.tool}</code> can send data
                      out.
                    </>
                  ) : (
                    'None of its tool calls were held.'
                  )}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Option({
  checked,
  onChange,
  title,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  children: string;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center justify-between gap-6 border-t py-4 last:border-b"
    >
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="block text-[0.9375rem] text-muted-foreground">{children}</span>
      </span>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        className="[--thumb-size:--spacing(6)] sm:[--thumb-size:--spacing(6)]"
      />
    </label>
  );
}

function Count({ value }: { value: number }) {
  const still = useReducedMotion();
  const number = useMotionValue(value);
  const text = useTransform(number, (n) => String(Math.round(n)));
  useEffect(() => {
    const controls = animate(number, value, { duration: still ? 0 : 0.5, ease: 'easeOut' });
    return () => controls.stop();
  }, [number, value, still]);
  return (
    <motion.span className="display text-[6rem] tabular-nums leading-[0.75]!">{text}</motion.span>
  );
}
