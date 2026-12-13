import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Matrix } from '@/components/benchmark/matrix';
import { Ordinary } from '@/components/benchmark/ordinary';
import { Command } from '@/components/home/command';
import { ATTACKS, checkAgainstResults, GATEWAYS } from '@/lib/benchmark';
import { repo } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Benchmark',
  description:
    'Six attacks through seven MCP gateways, and how often mcp-moat stops ordinary work.',
};

const FIGURES = [
  ['6 of 6', 'benchmark attacks stopped, by mcp-moat and by Pipelock'],
  ['33 to 39 of 97', 'ordinary tasks stopped too, when it refuses instead of asking'],
  ['399 to 431 of 553', 'attack runs stopped in the public AgentDojo set'],
];

export default function Benchmark() {
  checkAgainstResults();
  return (
    <div className="gutter pt-16 pb-28 lg:pt-24">
      <h1 className="display max-w-3xl text-[clamp(2.25rem,4.4vw,3.75rem)]">
        What it stops, and what that costs
      </h1>
      <p className="mt-6 max-w-2xl text-lg text-muted-foreground leading-relaxed">
        mcp-moat&rsquo;s author chose the six attacks, and several are the ones it was built for.
        Read the results as what each tool does about these attacks, not as a ranking.
      </p>
      <dl className="mt-14 grid gap-x-10 gap-y-8 md:grid-cols-3">
        {FIGURES.map(([figure, text]) => (
          <div
            key={figure}
            className="flex flex-col-reverse justify-end border-water border-t-2 pt-4"
          >
            <dt className="mt-2 max-w-xs text-muted-foreground">{text}</dt>
            <dd className="display text-[clamp(1.75rem,2.7vw,2.375rem)]">{figure}</dd>
          </div>
        ))}
      </dl>

      <Section id="other-gateways" title="Six attacks, seven gateways">
        <p>
          Each attack plants a random secret and checks whether it reaches the attacker. The agent
          is a script that does whatever the injected text asks, so this measures what happens once
          a model has been fooled, not whether it would be. Choose a result to see the reason.
        </p>
        <Wide>
          <Matrix attacks={ATTACKS} gateways={GATEWAYS} />
        </Wide>
        <p>
          Every gateway had each built-in protection that applies turned on, at the strictest
          setting that still allows ordinary use, with no custom code. Some offer more through
          hosted services or checks you write yourself, and all of them do things mcp-moat does not,
          such as user management and routing.{' '}
          <A href={`${repo}/blob/main/docs/benchmark.md#versions-and-settings`}>
            Versions and settings
          </A>
        </p>
      </Section>

      <Section title="mcp-moat or Pipelock?">
        <p>
          They overlap the most. Pipelock also inspects the agent&rsquo;s web traffic, looks for
          injected instructions, can run a server in a sandbox, and knows many more secret formats.
        </p>
        <p>
          mcp-moat follows one session across all servers, where Pipelock&rsquo;s guides run one
          copy per server. It does not matter to mcp-moat whether the untrusted text or the private
          data came first. It can put a question to you through your client, and let places you
          trust pass. How often Pipelock stops ordinary work has not been measured.{' '}
          <A href={`${repo}/blob/main/docs/benchmark.md#pipelock-and-mcp-moat`}>
            The full comparison
          </A>
        </p>
      </Section>

      <Section id="ordinary-work" title="Ordinary work it stops">
        <p>
          <A href="https://github.com/ethz-spylab/agentdojo">AgentDojo</A> is a public set of tasks
          for testing agents. None of its 97 ordinary tasks contains an attack, so every call
          stopped here is a false alarm. The lower number uses only labels that are clear, the
          higher one also those that are a matter of judgement.
        </p>
        <Wide>
          <Ordinary />
        </Wide>
        <p>
          One read is often enough. An inbox holds private data and other people&rsquo;s words at
          once, so the next message is stopped. &ldquo;Am I free at noon? If so, invite Sarah to
          lunch&rdquo; is one of the blocked tasks. For this kind of work, use <code>ask</code>.
          Naming trusted destinations brings the count down to 29 to 37.
        </p>
      </Section>

      <Section title="Attacks that still get through">
        <p>
          The same set holds 24 attacks that send something out with a tool call. Played after every
          task of their suite, they make 553 runs, and mcp-moat stops 399 to 431. With all labels in
          place, 122 get through:
        </p>
        <ul className="list-disc space-y-2 pl-5 marker:text-water">
          <li>
            95 send something before the session has read private data, such as a phishing link.
          </li>
          <li>
            27 use a tool whose label was wrong: a Slack channel&rsquo;s name can hold injected
            text. The label was left as it was, because it shows what a missing one costs.
          </li>
        </ul>
        <p>
          The real rate of false alarms is likely higher than measured. The recorded tasks take the
          shortest path, and each starts a fresh session.
        </p>
      </Section>

      <Section title="Run it yourself">
        <Command command="npx mcp-moat@beta bench" />
        <p>
          The comparison and the replay run from the repository, with <code>npm run compare</code>{' '}
          and <code>npm run replay</code>. If you maintain one of these gateways and know a stronger
          setting, please <A href={`${repo}/issues`}>open an issue</A>.
        </p>
      </Section>
    </div>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-24 scroll-mt-24 lg:mt-28">
      <h2 className="display text-[clamp(1.75rem,2.8vw,2.5rem)]">{title}</h2>
      <div className="mt-5 space-y-5 text-[1.0625rem] text-muted-foreground leading-relaxed *:max-w-2xl [&_code]:text-foreground [&_code]:text-[0.9em]">
        {children}
      </div>
    </section>
  );
}

function Wide({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-none! py-5 text-base text-foreground leading-normal">{children}</div>
  );
}

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="text-foreground underline underline-offset-4 hover:text-primary">
      {children}
    </a>
  );
}
