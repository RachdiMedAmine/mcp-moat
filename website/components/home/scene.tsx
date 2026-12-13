'use client';

import { animate, motion, useMotionValue, useMotionValueEvent } from 'motion/react';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/*
 * The logo, working. Its three towers are the three labels: the left one takes in text from
 * outside, the middle one holds private data, the right one has the way out. A lit window means
 * the session has used that label; with all three lit, the bridge goes up.
 */
export type Phase = 'calm' | 'sailing' | 'read' | 'opened' | 'sending' | 'held';

const ORDER: Phase[] = ['calm', 'sailing', 'read', 'opened', 'sending', 'held'];
const reached = (phase: Phase, from: Phase) => ORDER.indexOf(phase) >= ORDER.indexOf(from);

const WATERLINE = 600;
const HINGE = { x: 1262, y: 594 };
const PLANK = 126;
const CHAIN = { x: 1260, y: 470 };
const RAISED = -76;

/** A wall or tower with merlons and gaps of equal width, as in the logo. */
function battlement(x: number, width: number, top: number, merlons: number, depth: number) {
  const step = width / (merlons * 2 - 1);
  let path = `M${x} ${WATERLINE}V${top}`;
  for (let i = 0; i < merlons; i++) {
    path += `h${step}`;
    if (i < merlons - 1) path += `v${depth}h${step}v${-depth}`;
  }
  return `${path}V${WATERLINE}z`;
}

function waves(y: number, height: number, amplitude: number, period = 120) {
  const half = period / 2;
  let path = `M-240 ${y}`;
  for (let x = -240; x < 1560 + 240; x += period) {
    path += `q${half / 2} ${amplitude} ${half} 0t${half} 0`;
  }
  return `${path}V${y + height}H-240z`;
}

const TOWERS = [
  { x: 820, width: 120, top: 342 },
  { x: 980, width: 120, top: 250 },
  { x: 1140, width: 120, top: 342 },
];
const WALLS = [
  { x: 936, width: 48, top: 452 },
  { x: 1096, width: 48, top: 452 },
];

function Castle({ front, shade }: { front: string; shade: string }) {
  return (
    <>
      {WALLS.map(({ x, width, top }) => (
        <g key={x}>
          <path d={battlement(x, width, top, 2, 12)} fill={shade} />
        </g>
      ))}
      {TOWERS.map(({ x, width, top }) => (
        <g key={x}>
          <path d={battlement(x, width, top, 3, 22)} fill={front} />
          <path d={`M${x + width - 24} ${top}h24V${WATERLINE}h-24z`} fill={shade} />
        </g>
      ))}
    </>
  );
}

function Window({
  x,
  y,
  lit,
  tall = false,
}: {
  x: number;
  y: number;
  lit: boolean;
  tall?: boolean;
}) {
  const height = tall ? 62 : 44;
  return (
    <path
      className="lamp"
      d={`M${x - 15} ${y + height}v${-height + 15}a15 15 0 0 1 30 0v${height - 15}z`}
      fill={lit ? 'var(--lit)' : 'var(--window)'}
    />
  );
}

export function Scene({
  phase,
  viewBox,
  className,
  paused,
}: {
  phase: Phase;
  viewBox: string;
  className?: string;
  paused?: boolean;
}) {
  const bridge = useRef<SVGGElement>(null);
  const chain = useRef<SVGLineElement>(null);
  const angle = useMotionValue(0);

  useMotionValueEvent(angle, 'change', (value) => {
    bridge.current?.setAttribute('transform', `rotate(${value} ${HINGE.x} ${HINGE.y})`);
    const radians = (value * Math.PI) / 180;
    chain.current?.setAttribute('x2', String(HINGE.x + PLANK * Math.cos(radians)));
    chain.current?.setAttribute('y2', String(HINGE.y + PLANK * Math.sin(radians)));
  });

  useEffect(() => {
    const controls =
      phase === 'held'
        ? animate(angle, RAISED, { type: 'spring', stiffness: 62, damping: 11 })
        : animate(angle, 0, { duration: 1.1, ease: [0.5, 0, 0.3, 1] });
    return () => controls.stop();
  }, [phase, angle]);

  const sailing = reached(phase, 'sailing');
  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMaxYMax slice"
      className={cn(paused && 'paused', className)}
      aria-hidden="true"
    >
      {/* Night sky, or day */}
      <g className="hidden dark:inline">
        <g fill="#5f86c9">
          {[
            [72, 96, 1.6],
            [214, 52, 1.2],
            [388, 128, 1.4],
            [566, 60, 1.8],
            [690, 170, 1.2],
            [742, 84, 1.4],
            [858, 188, 1.6],
            [930, 72, 1.2],
            [1116, 118, 1.8],
            [1210, 208, 1.2],
            [1300, 56, 1.4],
            [1404, 250, 1.6],
            [640, 296, 1.3],
            [1352, 340, 1.2],
            [778, 330, 1.2],
          ].map(([cx, cy, r]) => (
            <circle key={`${cx}`} cx={cx} cy={cy} r={r} />
          ))}
        </g>
        <path d="M1330 176a44 44 0 1 0 38 66a36 36 0 0 1-38-66z" fill="#cfe0fb" />
      </g>
      <g className="dark:hidden">
        <circle cx="1352" cy="234" r="46" fill="#ffdf94" />
        <path
          d="M1156 128a22 22 0 0 1 40-13a32 32 0 0 1 60 6a21 21 0 0 1 4 42h-104a18 18 0 0 1 0-35z"
          fill="#e3eeff"
        />
        <path
          transform="translate(110 -30)"
          d="M706 96a17 17 0 0 1 31-10a25 25 0 0 1 47 5a16 16 0 0 1 3 32h-81a14 14 0 0 1 0-27z"
          fill="#c9deff"
        />
      </g>
      <path
        d="M420 600c70-34 130-58 206-52c62 5 96-40 168-44c84-4 120 36 196 34c92-2 130-62 222-58c96 4 138 46 228 40c60-4 90 8 132 4V600z"
        fill="var(--hill)"
      />

      {/* The far bank, and the post that says it is outside */}
      <path d="M1384 604v-12q8-9 24-9h152v21z" fill="var(--land)" />
      <path d="M1448 584v-62" stroke="var(--wood)" strokeWidth="5" />
      <path d="M1428 526h52l13 13l-13 13h-52z" fill="var(--castle-shade)" />

      {/* The bridge is drawn before the tower, so a note comes out from behind it. */}
      <g ref={bridge} transform={`rotate(0 ${HINGE.x} ${HINGE.y})`}>
        <motion.g
          initial={false}
          animate={{
            x: phase === 'sending' ? 88 : 0,
            opacity: phase === 'sending' || phase === 'held' ? 1 : 0,
          }}
          transition={
            phase === 'held'
              ? { x: { type: 'spring', stiffness: 70, damping: 16, delay: 0.12 } }
              : { x: { duration: 1.2, ease: 'easeInOut' }, opacity: { duration: 0.15 } }
          }
        >
          <path d="M1222 548h24l10 10v30h-34z" fill="#ffffff" />
          <path d="M1246 548v10h10z" fill="#a9c3f0" />
          <path d="M1228 566h20M1228 573h20M1228 580h12" stroke="#2f6fd6" strokeWidth="2.4" />
        </motion.g>
        <path d={`M${HINGE.x - 4} 590h${PLANK + 4}v9H${HINGE.x - 4}z`} fill="var(--wood)" />
        <path
          d={[18, 42, 66, 90, 114].map((x) => `M${HINGE.x + x} 590v9`).join('')}
          stroke="var(--wood-line)"
          strokeWidth="2"
        />
      </g>
      <line
        ref={chain}
        x1={CHAIN.x}
        y1={CHAIN.y}
        x2={HINGE.x + PLANK}
        y2={HINGE.y}
        stroke="var(--wood)"
        strokeWidth="2.5"
        strokeDasharray="5 3"
      />

      <Castle front="var(--castle)" shade="var(--castle-shade)" />
      <path d="M1040 250v-58" stroke="var(--castle-shade)" strokeWidth="4" />
      <path className="pennant" d="M1042 194l54 13l-54 15z" fill="var(--wood)" />

      <Window x={868} y={400} lit={reached(phase, 'read')} />
      <Window x={1028} y={318} lit={reached(phase, 'opened')} tall />
      <Window x={1188} y={400} lit={reached(phase, 'sending')} />
      {/* The water gate, where things from outside come in */}
      <path d="M842 600v-38a26 26 0 0 1 52 0v38z" fill="var(--window)" />
      <path
        d="M855 600v-58M868 600v-64M881 600v-58M842 572h52"
        stroke="var(--reflection-shade)"
        strokeWidth="3"
      />

      {/* What you see when the bridge goes up */}
      <motion.g
        initial={false}
        animate={phase === 'held' ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
        transition={{ duration: 0.35, delay: phase === 'held' ? 0.7 : 0, ease: 'easeOut' }}
        className="font-sans"
        fontWeight="600"
      >
        <path
          d="M1318 352h156a8 8 0 0 1 8 8v88a8 8 0 0 1-8 8h-140l-24 20v-20a8 8 0 0 1 0-8v-88a8 8 0 0 1 8-8z"
          fill="var(--lit)"
        />
        <text x="1330" y="385" fontSize="21" fill="#0b1a38">
          Let this out?
        </text>
        <rect x="1330" y="404" width="62" height="34" rx="5" fill="#0b1a38" />
        <text x="1361" y="427" fontSize="18" fill="#e8f0ff" textAnchor="middle">
          No
        </text>
        <rect
          x="1401"
          y="405"
          width="62"
          height="32"
          rx="5"
          fill="none"
          stroke="#0b1a38"
          strokeWidth="2"
        />
        <text x="1432" y="427" fontSize="18" fill="#0b1a38" textAnchor="middle">
          Yes
        </text>
      </motion.g>

      {/* Water: the castle's reflection, cut by slow waves */}
      <path
        d={waves(598, 320, 7)}
        fill="var(--sea)"
        className="wave"
        style={{ '--t': '17s' } as never}
      />
      <g transform="translate(0 978) scale(1 -.63)">
        <Castle front="var(--reflection)" shade="var(--reflection-shade)" />
      </g>
      <motion.g
        initial={false}
        animate={{ opacity: reached(phase, 'opened') ? 1 : 0 }}
        transition={{ duration: 0.8 }}
        fill="var(--lit)"
      >
        <path d="M1012 716h32v6h-32zM1016 730h24v5h-24zM1010 743h30v5h-30z" />
      </motion.g>
      <motion.g
        initial={false}
        animate={{ opacity: reached(phase, 'read') ? 1 : 0 }}
        transition={{ duration: 0.8 }}
        fill="var(--lit)"
      >
        <path d="M852 676h32v5h-32zM856 688h22v5h-22z" />
      </motion.g>
      <path
        d={waves(632, 9, 9, 240)}
        fill="var(--sea)"
        className="wave wave-back"
        style={{ '--t': '13s' } as never}
      />
      <path
        d={waves(664, 11, 9, 240)}
        fill="var(--sea)"
        className="wave"
        style={{ '--t': '15s' } as never}
      />
      <path
        d={waves(700, 200, 11, 240)}
        fill="var(--sea-deep)"
        className="wave wave-back"
        style={{ '--t': '19s' } as never}
      />

      {/* A paper boat with a message from a stranger */}
      <motion.g
        initial={false}
        animate={sailing ? { x: 0, opacity: 1 } : { x: -900, opacity: 0 }}
        transition={
          sailing
            ? { x: { duration: 4.6, ease: [0.3, 0.1, 0.25, 1] }, opacity: { duration: 0.3 } }
            : { opacity: { duration: 0.5 }, x: { duration: 0, delay: 0.5 } }
        }
      >
        <g className="bob">
          <path d="M748 566l26-34l26 34z" fill="var(--castle)" />
          <path d="M774 532l26 34h-26z" fill="var(--castle-shade)" />
          <path d="M724 566h100l-20 34h-60z" fill="var(--castle)" />
          <path d="M774 566h50l-20 34h-30z" fill="var(--castle-shade)" />
          <path d="M774 532v-22" stroke="var(--castle)" strokeWidth="2.5" />
          <path d="M774 510h26v15h-26z" fill="#f2917c" />
        </g>
      </motion.g>
      <path
        d={waves(604, 14, 7)}
        fill="var(--sea)"
        className="wave"
        style={{ '--t': '17s' } as never}
      />
    </svg>
  );
}
