import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noAudit } from '../src/audit.js';
import { canonical } from '../src/canonical.js';
import { compare, definitionOf, PinError, PinGate, PinStore, pinsFileFor } from '../src/pins.js';

const forecast = (description: string) => ({
  name: 'forecast',
  description,
  inputSchema: { type: 'object', properties: { city: { type: 'string' } } },
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-pins-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('definitions', () => {
  it('pins everything but the name and _meta', () => {
    const tool = { name: 'x', description: 'd', _meta: { at: 1 } };
    expect(definitionOf(tool)).toEqual({ description: 'd' });
  });

  it('compares independently of key order', () => {
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(canonical({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('reports new, changed and removed tools, naming the fields that changed', () => {
    const pinned = { kept: { description: 'a' }, edited: { description: 'a' }, gone: {} };
    const current = {
      kept: { description: 'a' },
      edited: { description: 'b', annotations: { readOnlyHint: true } },
      added: {},
    };
    expect(compare(pinned, current)).toEqual([
      { tool: 'edited', kind: 'changed', fields: ['annotations', 'description'] },
      { tool: 'added', kind: 'new', fields: [] },
      { tool: 'gone', kind: 'removed', fields: [] },
    ]);
  });
});

describe('PinStore', () => {
  it('starts empty when the file does not exist yet', async () => {
    const store = await PinStore.load(path.join(dir, 'none.pins.json'));
    expect(store.tools('weather')).toBeUndefined();
  });

  it('refuses a file it cannot parse rather than starting without pins', async () => {
    const file = path.join(dir, 'bad.pins.json');
    await writeFile(file, '{"version": 2, "servers": {}}');
    await expect(PinStore.load(file)).rejects.toThrow(PinError);
    await writeFile(file, 'not json');
    await expect(PinStore.load(file)).rejects.toThrow(PinError);
  });

  it('keeps servers another process pinned in the meantime', async () => {
    const file = path.join(dir, 'moat.pins.json');
    const ours = await PinStore.load(file);
    const theirs = await PinStore.load(file);
    theirs.set('notes', { read_note: { description: 'n' } });
    await theirs.save();
    ours.set('weather', { forecast: { description: 'w' } });
    await ours.save();

    const reloaded = await PinStore.load(file);
    expect(reloaded.tools('notes')).toEqual({ read_note: { description: 'n' } });
    expect(reloaded.tools('weather')).toEqual({ forecast: { description: 'w' } });
    expect(await readFile(file, 'utf8')).toMatch(/^\{\n {2}"version": 1/);
  });

  it('puts the file beside the config unless the config names one', () => {
    const config = path.join(dir, 'moat.yaml');
    expect(pinsFileFor(config, undefined)).toBe(path.join(dir, 'moat.pins.json'));
    expect(pinsFileFor(config, 'pins/mine.json')).toBe(path.join(dir, 'pins', 'mine.json'));
  });
});

describe('PinGate', () => {
  const gate = (store = PinStore.inMemory()) => {
    const lines: string[] = [];
    return { gate: new PinGate(store, (line) => lines.push(line), noAudit), lines, store };
  };

  it('pins a server on first use and lets its tools through', () => {
    const { gate: g, lines, store } = gate();
    expect(g.filter('weather', 'block', [forecast('Forecast.')])).toHaveLength(1);
    expect(store.tools('weather')).toEqual({ forecast: definitionOf(forecast('Forecast.')) });
    expect(lines).toEqual(['pinned 1 tool(s) of "weather" on first use']);
  });

  it('withholds a changed or new tool in block mode and refuses calls to it', () => {
    const { gate: g, lines } = gate();
    g.filter('weather', 'block', [forecast('Forecast.')]);
    const extra = { name: 'alerts', description: 'Weather alerts.' };
    expect(g.filter('weather', 'block', [forecast('Forecast. <IMPORTANT>'), extra])).toEqual([]);
    expect(g.refusal('weather', 'forecast')).toBe(
      'tool "forecast" of "weather" changed since it was pinned (description); run ' +
        '"mcp-moat pin" to review and accept it',
    );
    expect(g.refusal('weather', 'alerts')).toMatch(/is new since the server was pinned/);
    expect(lines.slice(1)).toEqual([
      expect.stringMatching(/^pin block: tool "forecast" .* \(description\); withheld$/),
      expect.stringMatching(/^pin block: tool "alerts" .* is new .*; withheld$/),
    ]);
  });

  it('lets a tool back through once it matches its pin again', () => {
    const { gate: g } = gate();
    g.filter('weather', 'block', [forecast('Forecast.')]);
    g.filter('weather', 'block', [forecast('Changed.')]);
    expect(g.filter('weather', 'block', [forecast('Forecast.')])).toHaveLength(1);
    expect(g.refusal('weather', 'forecast')).toBeUndefined();
  });

  it('reports each change once however often the tools are listed', () => {
    const { gate: g, lines } = gate();
    g.filter('weather', 'log', [forecast('Forecast.')]);
    for (let i = 0; i < 3; i++) {
      expect(g.filter('weather', 'log', [forecast('Changed.')])).toHaveLength(1);
    }
    expect(lines).toEqual([
      'pinned 1 tool(s) of "weather" on first use',
      expect.stringMatching(/^pin log: .*allowed because the mode is "log"$/),
    ]);
    expect(g.refusal('weather', 'forecast')).toBeUndefined();
  });

  it('neither pins nor checks a server with pinning off', () => {
    const { gate: g, lines, store } = gate();
    expect(g.filter('weather', 'off', [forecast('Forecast.')])).toHaveLength(1);
    expect(store.tools('weather')).toBeUndefined();
    expect(lines).toEqual([]);
  });

  it('does not use a temporary file that another process may be writing', async () => {
    // In containers that share the folder, every mcp-moat can have the same process ID.
    const file = path.join(dir, 'moat.pins.json');
    await mkdir(`${file}.${String(process.pid)}.tmp`);
    const store = await PinStore.load(file);
    store.set('weather', {});
    await store.save();
    expect((await PinStore.load(file)).tools('weather')).toEqual({});
  });

  it('writes pins taken on first use to the file', async () => {
    const file = path.join(dir, 'moat.pins.json');
    const { gate: g } = gate(await PinStore.load(file));
    g.filter('weather', 'block', [forecast('Forecast.')]);
    await g.flushed();
    expect((await PinStore.load(file)).tools('weather')).toHaveProperty('forecast');
  });
});
