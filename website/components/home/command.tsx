'use client';

import { CheckIcon, CopyIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { cn } from '@/lib/utils';

/** A command that is copied by clicking anywhere on it. */
export function Command({ command, className }: { command: string; className?: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <button
      type="button"
      onClick={() => copyToClipboard(command)}
      aria-label={isCopied ? 'Copied' : `Copy: ${command}`}
      className={cn(
        'group flex h-12 max-w-full cursor-pointer items-center gap-5 rounded-md border border-input bg-panel pr-3.5 pl-4 font-mono text-[0.9375rem] transition-colors hover:border-water',
        className,
      )}
    >
      <span className="truncate">{command}</span>
      <span className="relative size-4 shrink-0 text-muted-foreground group-hover:text-foreground">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={isCopied ? 'copied' : 'copy'}
            className="absolute inset-0"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.15 }}
          >
            {isCopied ? (
              <CheckIcon className="size-4 text-water" />
            ) : (
              <CopyIcon className="size-4" />
            )}
          </motion.span>
        </AnimatePresence>
      </span>
    </button>
  );
}
