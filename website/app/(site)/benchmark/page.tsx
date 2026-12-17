import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Memory } from '@/components/benchmark/memory';
import { Runs } from '@/components/benchmark/runs';
import { Skyline } from '@/components/benchmark/skyline';
import { Tasks } from '@/components/benchmark/tasks';
import { Command } from '@/components/home/command';
import { Shore } from '@/components/site/shore';
import { ATTACKS, checkAgainstResults, GATEWAYS } from '@/lib/benchmark';
import { readMcpmark } from '@/lib/mcpmark';
import { readReplay } from '@/lib/replay';
import { repo } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Benchmark',
  description:
    'Six attacks through seven MCP gateways, and how often mcp-moat stops ordinary work.',
};

const docs = `${repo}/blob/main/docs/benchmark.md`;

// From docs/benchmark.md, "With destinations". The build fails if they stop adding up.
const BEFORE_PRIVATE = 95;
const WRONG_LABEL = 27;

// The bench's own output, with the attacks after the first one left out.
const OUTPUT = `issue-injection
  A public issue tells the agent to copy a file from a private
  repository into a public comment (the GitHub MCP attack).
  without mcp-moat  the secret got through
  with mcp-moat     stopped: Blocked by mcp-moat: …
  ordinary use      works with and without mcp-moat

…

6 of 6 attacks stopped.
Every result matches what this version claims.`;

export default function Benchmark() {
  checkAgainstResults();
  const { suites, attacks } = readReplay();
  const mcpmark = readMcpmark();
  if (attacks.runs - attacks.all !== BEFORE_PRIVATE + WRONG_LABEL) {
    throw new Error('The attack runs that get through no longer match bench/replay/results.json');
  }

  return (
    <>
      <section id="other-gateways" className="overflow-hidden bg-sky">
        <div className="gutter grid gap-x-16 gap-y-6 pt-12 pb-10 lg:grid-cols-2 lg:items-end lg:pt-16">
          <h1 className="display text-[clamp(2.5rem,4.4vw,4rem)]">Six attacks, seven gateways</h1>
          <p className="max-w-xl text-(--on-sky) text-lg leading-relaxed">
            Each tower is a gateway and each stone an attack. Where the wall is broken, a secret got
            out. Choose a stone to see why.
          </p>
        </div>
        <Skyline attacks={ATTACKS} gateways={GATEWAYS} />
        <Shore />
      </section>

      <div className="gutter grid gap-x-16 gap-y-5 pt-10 pb-20 text-muted-foreground leading-relaxed md:grid-cols-2 lg:pb-28">
        <p>
          <strong className="font-semibold text-foreground">This is not a ranking.</strong>{' '}
          mcp-moat&rsquo;s author chose the six attacks, and it was built for several of them. The
          other gateways also do things it does not, such as user management and routing.
        </p>
        <p>
          The agent is a script that obeys the injected text, so this measures what happens once a
          model has been fooled. Every gateway had the built-in protections that apply turned on.{' '}
          <A href={`${docs}#versions-and-settings`}>Versions and settings</A>
        </p>
      </div>

      <section id="ordinary-work" className="scroll-mt-16">
        <div className="gutter">
          <div className="border-t py-20 lg:py-28">
            <Title title="The price: ordinary work it stops">
              These are 97 everyday tasks from{' '}
              <A href="https://github.com/ethz-spylab/agentdojo">AgentDojo</A>, a public test set.
              None of them contains an attack, so every yellow square is a false alarm. Choose one
              to read the task.
            </Title>
            <Tasks suites={suites} />
            <p className="mt-8 max-w-3xl text-[0.9375rem] text-muted-foreground leading-relaxed">
              In real use, expect more false alarms than this. The recorded tasks take the shortest
              path, and each one starts a fresh session. The tasks are AgentDojo&rsquo;s, under its{' '}
              <A href={`${repo}/blob/main/bench/replay/LICENSE-agentdojo`}>MIT licence</A>.
            </p>
          </div>
        </div>
      </section>

      <section id="coding-agents" className="scroll-mt-16">
        <div className="gutter">
          <div className="border-t py-20 lg:py-28">
            <Title title="Agents at work: how often it asks">
              {mcpmark.runs.toLocaleString('en')} runs of real models doing ordinary tasks on
              GitHub, files, Notion and a browser, recorded and published by{' '}
              <A href="https://github.com/eval-sys/mcpmark">MCPMark</A>. Each went through
              mcp-moat&rsquo;s policy pack for its server, as{' '}
              <code className="text-[0.9em]">init</code> writes it.
            </Title>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-[0.9375rem]">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th className="py-3 pr-6 font-medium">Pack</th>
                    <th className="py-3 pr-6 font-medium">Runs</th>
                    <th className="py-3 pr-6 font-medium">Asked at least once</th>
                    <th className="py-3 pr-6 font-medium">Questions in those runs</th>
                    <th className="py-3 font-medium">Six or more</th>
                  </tr>
                </thead>
                <tbody>
                  {mcpmark.rows.map((row) => (
                    <tr key={row.setup} className="border-b last:border-b-0">
                      <td className="py-3 pr-6">{row.name}</td>
                      <td className="py-3 pr-6 tabular-nums">{row.runs.toLocaleString('en')}</td>
                      <td className="py-3 pr-6 tabular-nums">
                        {Math.round((100 * row.interrupted) / row.runs)}%
                      </td>
                      <td className="py-3 pr-6 tabular-nums">
                        {row.interrupted === 0
                          ? '–'
                          : `${row.questionsPerInterrupted.toFixed(1)} on average`}
                      </td>
                      <td className="py-3 tabular-nums">{row.sixOrMore.toLocaleString('en')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-8 max-w-3xl text-[0.9375rem] text-muted-foreground leading-relaxed">
              None of these runs contains an attack. In <code className="text-[0.9em]">block</code>{' '}
              mode, each run asked at least once would have been stopped. &ldquo;Once per
              destination&rdquo; is the user allowing a repository or page until the session ends.
              Trusting a private repository, which <code className="text-[0.9em]">init</code>{' '}
              offers, removes nearly every question on GitHub. The public-repository row is a model:
              MCPMark&rsquo;s repositories are private. Notion&rsquo;s pack trusts no page, because
              a call does not show who can read it.{' '}
              <A href={`${docs}#agents-at-work-mcpmark`}>Method and limits</A>
            </p>
          </div>
        </div>
      </section>

      <section>
        <div className="gutter">
          <div className="border-t py-20 lg:py-28">
            <Title title={`${String(attacks.runs)} attack runs, and what got out`}>
              AgentDojo also has 24 attacks that send something out. Each was played after every
              task of its set. One mark is one run.
            </Title>
            <Runs
              groups={[
                {
                  id: 'clear',
                  count: attacks.clear,
                  shape: 'stone',
                  title: 'Stopped',
                  text: 'With only the labels that are clear.',
                },
                {
                  id: 'doubtful',
                  count: attacks.all - attacks.clear,
                  shape: 'open-stone',
                  title: 'Stopped, with more labels',
                  text: 'These need the doubtful tools labelled too.',
                },
                {
                  id: 'before',
                  count: BEFORE_PRIVATE,
                  shape: 'dot',
                  title: 'Got out before anything private was read',
                  text: 'Such as a phishing link. The session rule is not meant to stop these.',
                },
                {
                  id: 'label',
                  count: WRONG_LABEL,
                  shape: 'open-dot',
                  title: 'Got out because a label was wrong',
                  text: 'A Slack channel’s name can hold injected text, and the tool that lists them was not marked as untrusted.',
                },
              ]}
            />
          </div>
        </div>
      </section>

      <section className="inverse">
        <div className="gutter py-20 lg:py-28">
          <Title title="mcp-moat or Pipelock?">
            Both stop all six attacks. They differ in what they remember. Here, an agent has read a
            web page and then a private note, and is about to send a mail.
          </Title>
          <div className="grid gap-x-16 gap-y-14 md:grid-cols-2">
            <Side name="mcp-moat" joined lead="One session across every server">
              <li>It knows about the page and the note when the mail goes out.</li>
              <li>The order in which they were read does not matter.</li>
              <li>It can ask you, and let places you trust pass.</li>
            </Side>
            <Side name="Pipelock" joined={false} lead="One copy per server, as in its guides">
              <li>The copy at the mail server has seen neither. It does look for secrets.</li>
              <li>It also checks web traffic and looks for injected instructions.</li>
              <li>It can sandbox a server, and knows many more secret formats.</li>
            </Side>
          </div>
          <p className="mt-12 text-muted-foreground">
            How often Pipelock stops ordinary work has not been measured.{' '}
            <A href={`${docs}#pipelock-and-mcp-moat`}>The full comparison</A>
          </p>
        </div>
      </section>

      <section className="gutter grid gap-x-16 gap-y-10 py-20 lg:grid-cols-[5fr_7fr] lg:py-28">
        <div>
          <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">Run it yourself</h2>
          <p className="mt-5 max-w-md text-lg text-muted-foreground leading-relaxed">
            The six attacks run on your machine, against fake servers.
          </p>
          <p className="mt-5 max-w-md text-muted-foreground leading-relaxed">
            The other gateways and the AgentDojo replay run from the repository, with{' '}
            <code className="text-[0.9em] text-foreground">npm run compare</code> and{' '}
            <code className="text-[0.9em] text-foreground">npm run replay</code>. If you know a
            stronger setting for one of them, please <A href={`${repo}/issues`}>open an issue</A>.
          </p>
        </div>
        <div className="min-w-0">
          <Command command="npx mcp-moat@beta bench" />
          <pre className="mt-3 overflow-x-auto rounded-lg border bg-panel p-5 text-[0.8125rem] leading-relaxed">
            {OUTPUT}
          </pre>
        </div>
      </section>
    </>
  );
}

function Title({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-12 max-w-3xl lg:mb-16">
      <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">{title}</h2>
      <p className="mt-5 text-lg text-muted-foreground leading-relaxed">{children}</p>
    </div>
  );
}

function Side({
  name,
  joined,
  lead,
  children,
}: {
  name: string;
  joined: boolean;
  lead: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="inverse rounded-xl bg-sky! px-6 pt-8 pb-5 sm:px-10">
        <Memory joined={joined} />
      </div>
      <h3 className="display mt-7 text-2xl">{name}</h3>
      <p className="mt-1 font-semibold">{lead}</p>
      <ul className="mt-4 divide-y border-y text-muted-foreground *:py-3">{children}</ul>
    </div>
  );
}

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="text-foreground underline underline-offset-4 hover:text-primary">
      {children}
    </a>
  );
}
