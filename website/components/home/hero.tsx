'use client';

import { ArrowRightIcon, PauseIcon, PlayIcon } from 'lucide-react';
import { useInView, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Command } from '@/components/home/command';
import { Scene, type Phase } from '@/components/home/scene';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const TIMELINE: { phase: Phase; ms: number; step: number }[] = [
  { phase: 'calm', ms: 900, step: -1 },
  { phase: 'sailing', ms: 4300, step: 0 },
  { phase: 'read', ms: 1900, step: 0 },
  { phase: 'opened', ms: 2600, step: 1 },
  { phase: 'sending', ms: 1300, step: 2 },
  { phase: 'held', ms: 6500, step: 2 },
];

const STEPS = [
  {
    at: 1,
    title: 'It reads a message',
    text: 'A stranger wrote it, and hid an instruction inside.',
  },
  {
    at: 3,
    title: 'It opens your files',
    text: 'The agent does as it was told and fetches private notes.',
  },
  { at: 4, title: 'It tries to post them', text: 'The bridge goes up, and you are asked first.' },
];

export function Hero() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const still = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const visible = useInView(ref, { amount: 0.3 });

  useEffect(() => {
    if (!playing || !visible || still) return;
    const timer = setTimeout(
      () => setIndex((current) => (current + 1) % TIMELINE.length),
      TIMELINE[index]?.ms,
    );
    return () => clearTimeout(timer);
  }, [index, playing, visible, still]);

  // Without motion, the picture is the moment that matters.
  const current = TIMELINE[still ? TIMELINE.length - 1 : index] ?? { phase: 'calm', step: -1 };
  const scene = { phase: current.phase as Phase, paused: !playing };

  return (
    <section
      ref={ref}
      className="relative flex flex-col overflow-hidden xl:bg-[#0f3276] xl:min-h-[min(calc(100svh-4rem),58rem)]"
    >
      <Scene
        {...scene}
        viewBox="90 0 1440 800"
        className="absolute inset-x-0 top-0 hidden h-full w-full bg-background xl:block [@media(max-height:800px)]:h-[calc(100%-4.5rem)]"
      />
      <div className="gutter relative flex flex-1 flex-col">
        <div className="pt-12 xl:w-[48%] xl:pt-[clamp(2.5rem,8vh,5.5rem)]">
          <h1 className="display max-w-[38rem] text-wrap lg:text-balance text-[clamp(2.5rem,4.1vw,3.875rem)]">
            Your AI agent asks before private data leaves.
          </h1>
          <p className="mt-6 max-w-[31rem] text-lg text-muted-foreground leading-relaxed">
            mcp-moat sits between your agent and its MCP tools. When a session has read both a
            stranger&rsquo;s words and your private data, nothing goes out without your yes.
          </p>
          <div className="mt-8 flex flex-col items-start gap-4">
            <Command command="npm install -g mcp-moat@beta" />
            <Button
              variant="link"
              size="lg"
              className="px-0 sm:text-base"
              render={<Link href="/docs/quick-start" />}
            >
              Set it up in five minutes
              <ArrowRightIcon />
            </Button>
          </div>
        </div>
      </div>
      <Scene
        {...scene}
        viewBox="680 170 850 600"
        className="-mt-4 block aspect-[17/12] w-full md:hidden"
      />
      <Scene
        {...scene}
        viewBox="440 180 1090 590"
        className="-mt-10 hidden aspect-[109/59] w-full md:block xl:hidden"
      />
      <div className="relative bg-[#0f3276] xl:bg-transparent">
        <div className="gutter flex items-end gap-6 pb-7 xl:pt-24">
          <ol className="grid flex-1 gap-x-8 gap-y-1 md:grid-cols-3">
            {STEPS.map(({ at, title, text }, step) => {
              const active = step === current.step;
              return (
                <li key={title}>
                  <button
                    type="button"
                    onClick={() => setIndex(at)}
                    className={cn(
                      'group w-full cursor-pointer border-t-2 py-3 text-left transition-colors duration-500',
                      active ? 'border-lantern' : 'border-ice/25 hover:border-ice/60',
                    )}
                  >
                    <span
                      className={cn(
                        'block font-semibold transition-colors duration-500',
                        active ? 'text-ice' : 'text-ice/80',
                      )}
                    >
                      {title}
                    </span>
                    <span className="mt-0.5 block text-ice/75 text-sm leading-snug">{text}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {!still && (
            <Button
              variant="ghost"
              size="icon-lg"
              className="mb-3 text-ice hover:bg-ice/10 max-md:absolute max-md:top-3 max-md:right-4 max-md:hidden"
              onClick={() => setPlaying(!playing)}
              aria-label={playing ? 'Pause the animation' : 'Play the animation'}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
          )}
        </div>
      </div>
      <Shore />
    </section>
  );
}

/** Ends the water in a wave, in the colour of the section below. */
function Shore() {
  return (
    <svg
      className="relative -mb-px block h-4 w-full bg-[#0f3276] text-background"
      aria-hidden="true"
    >
      <defs>
        <pattern id="shore" width="120" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8q15 9 30 0t30 0t30 0t30 0V16H0z" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height="16" fill="url(#shore)" />
    </svg>
  );
}
