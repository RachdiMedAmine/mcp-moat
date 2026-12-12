import { describe, expect, it } from 'vitest';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';
import { MemoryEventStore } from '../src/listen.js';

const note = (n: number): JSONRPCMessage => ({ jsonrpc: '2.0', method: 'n', params: { n } });

describe('MemoryEventStore', () => {
  it('replays only what came after the last event, on the same stream', async () => {
    const store = new MemoryEventStore();
    const first = await store.storeEvent('a', note(1));
    await store.storeEvent('b', note(2));
    await store.storeEvent('a', note(3));
    const replayed: unknown[] = [];
    const stream = await store.replayEventsAfter(first, {
      send: (_, message) => {
        replayed.push(message);
        return Promise.resolve();
      },
    });
    expect(stream).toBe('a');
    expect(replayed).toEqual([note(3)]);
    expect(await store.getStreamIdForEventId(first)).toBe('a');
  });

  it('forgets the oldest events past its limit, and refuses an ID it no longer has', async () => {
    const store = new MemoryEventStore(2);
    const oldest = await store.storeEvent('a', note(1));
    await store.storeEvent('a', note(2));
    await store.storeEvent('a', note(3));
    await expect(
      store.replayEventsAfter(oldest, { send: () => Promise.resolve() }),
    ).rejects.toThrow(/unknown or expired/);
  });
});
