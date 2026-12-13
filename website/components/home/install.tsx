'use client';

import Link from 'next/link';
import { Command } from '@/components/home/command';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs';
import { image } from '@/lib/site';

const CLIENT = `{
  "mcpServers": {
    "moat": {
      "command": "mcp-moat",
      "args": ["--config", "/home/sam/moat.yaml"]
    }
  }
}`;

const CLIENT_DOCKER = `{
  "mcpServers": {
    "moat": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "..."]
    }
  }
}`;

export function Install() {
  return (
    <section className="gutter grid gap-x-20 gap-y-10 pt-24 pb-28 lg:grid-cols-[5fr_7fr] lg:pt-32 lg:pb-36">
      <div>
        <h2 className="display text-[clamp(2rem,3.4vw,3rem)]">Put it in front of your servers.</h2>
        <p className="mt-5 max-w-md text-lg text-muted-foreground leading-relaxed">
          Your MCP client starts it like any other server. It runs on your machine, with no account
          and no telemetry.
        </p>
        <Button size="xl" className="mt-8" render={<Link href="/docs/quick-start" />}>
          Read the quick start
        </Button>
      </div>
      <Tabs defaultValue="npm" className="min-w-0 gap-6">
        <TabsList>
          <TabsTab value="npm">npm</TabsTab>
          <TabsTab value="docker">Docker</TabsTab>
        </TabsList>
        <TabsPanel value="npm">
          <Steps
            client={CLIENT}
            steps={[
              ['Install it. You need Node 22 or later.', 'npm install -g mcp-moat@beta'],
              [
                'Write a policy for the servers you use.',
                'mcp-moat init --folder ~/projects/site filesystem github',
              ],
            ]}
          />
        </TabsPanel>
        <TabsPanel value="docker">
          <Steps
            client={CLIENT_DOCKER}
            steps={[
              ['Make a folder for the policy and the log.', 'mkdir moat'],
              [
                'Write a policy for the servers you use.',
                `docker run --rm -v "$PWD/moat:/moat" -v "$HOME/projects/site:/work" ${image}:beta init --folder /work filesystem github`,
              ],
            ]}
          />
        </TabsPanel>
      </Tabs>
    </section>
  );
}

function Steps({ steps, client }: { steps: string[][]; client: string }) {
  return (
    <ol className="space-y-7">
      {steps.map(([text, command]) => (
        <li key={command}>
          <p className="mb-2.5 font-medium">{text}</p>
          <Command command={command ?? ''} className="w-full justify-between" />
        </li>
      ))}
      <li>
        <p className="mb-2.5 font-medium">
          Paste the entry it prints into your client, in place of the servers themselves.
        </p>
        <pre className="overflow-x-auto rounded-md border bg-panel p-4 font-mono text-[0.8125rem] text-muted-foreground leading-relaxed sm:text-sm">
          {client}
        </pre>
      </li>
    </ol>
  );
}
