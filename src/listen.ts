import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  localhostHostValidation,
  localhostOriginValidation,
  NodeStreamableHTTPServerTransport,
} from '@modelcontextprotocol/node';
import {
  isInitializeRequest,
  type EventId,
  type EventStore,
  type JSONRPCMessage,
  type StreamId,
  type Transport,
} from '@modelcontextprotocol/server';
import { isLoopback } from './config.js';

/** Runs one client session over the given transport; resolves when the session ends. */
export type SessionRunner = (upstream: Transport, ready: () => void) => Promise<void>;

export interface ListenOptions {
  host: string;
  port: number;
  /** Clients must send it as `Authorization: Bearer <token>`. */
  token: string;
  session: SessionRunner;
  log: (line: string) => void;
  maxSessions?: number;
  /** A session with no request in flight for this long is closed. */
  idleMs?: number;
}

export interface Listener {
  url: string;
  /** Ends every session and stops listening. */
  close(): Promise<void>;
}

export const MCP_PATH = '/mcp';
export const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

interface Session {
  transport: NodeStreamableHTTPServerTransport;
  done: Promise<void>;
  inFlight: number;
  lastSeen: number;
}

/**
 * Serves MCP over Streamable HTTP on a loopback address. Each client session gets its own
 * transport and its own run of the session (its own servers, session state and audit log),
 * exactly as one stdio client would.
 */
export async function listen(options: ListenOptions): Promise<Listener> {
  const { host, port, token, session: runSession, log } = options;
  const maxSessions = options.maxSessions ?? 16;
  const idleMs = options.idleMs ?? 30 * 60 * 1000;
  if (!isLoopback(host)) {
    // There is no TLS here, so the token would cross the network in the clear.
    throw new Error(`--listen must be a loopback address such as 127.0.0.1, not ${host}`);
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`the token must be at least ${String(MIN_TOKEN_LENGTH)} characters`);
  }

  const expected = digest(`Bearer ${token}`);
  const sessions = new Map<string, Session>();
  let starting = 0;
  const hostAllowed = localhostHostValidation();
  const originAllowed = localhostOriginValidation();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== MCP_PATH) {
      reply(res, 404, 'Not found');
      return;
    }
    // A web page in the user's browser can reach a loopback port; checking Host and Origin
    // stops it from talking to mcp-moat through DNS rebinding.
    if (!hostAllowed(req, res) || !originAllowed(req, res)) return;
    const authorization = req.headers.authorization;
    if (authorization === undefined || !timingSafeEqual(digest(authorization), expected)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      reply(res, 401, 'Unauthorized');
      return;
    }

    const sessionId = req.headers['mcp-session-id'];
    if (typeof sessionId === 'string') {
      const session = sessions.get(sessionId);
      // The client must start a new session, as the specification says for a 404.
      if (!session) {
        reply(res, 404, 'Session not found');
        return;
      }
      return serve(session, req, res);
    }
    if (req.method !== 'POST') {
      reply(res, 400, 'Missing Mcp-Session-Id header');
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      if (error instanceof TooLarge) reply(res, 413, 'Request too large');
      else reply(res, 400, 'Body is not JSON');
      return;
    }
    // Each session starts servers, so only an initialize request may start one.
    if (!isInitializeRequest(body)) {
      reply(res, 400, 'A new session must start with an initialize request');
      return;
    }
    if (sessions.size + starting >= maxSessions) {
      reply(res, 503, 'Too many sessions');
      return;
    }
    await start(req, res, body);
  }

  async function start(req: IncomingMessage, res: ServerResponse, body: unknown) {
    starting += 1;
    const transport: NodeStreamableHTTPServerTransport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      eventStore: new MemoryEventStore(),
      onsessioninitialized: (id) => {
        sessions.set(id, session);
      },
    });
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => (markReady = resolve));
    const done = runSession(transport, markReady);
    const session: Session = { transport, done, inFlight: 0, lastSeen: Date.now() };
    const started = await Promise.race([ready.then(() => true), done.then(() => false)]).catch(
      (error: unknown) => {
        log(`a session could not start: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      },
    );
    starting -= 1;
    if (!started) {
      reply(res, 502, 'mcp-moat could not start the session');
      return;
    }
    void done
      .catch((error: unknown) => {
        log(
          `session ended with an error: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        if (transport.sessionId !== undefined) sessions.delete(transport.sessionId);
      });
    await serve(session, req, res, body);
    // An initialize the transport refused (a protocol version it does not speak, say) leaves a
    // session nobody can reach; end it rather than leave its servers running.
    if (transport.sessionId === undefined || !sessions.has(transport.sessionId)) {
      await transport.close();
    }
  }

  async function serve(
    session: Session,
    req: IncomingMessage,
    res: ServerResponse,
    body?: unknown,
  ) {
    session.inFlight += 1;
    session.lastSeen = Date.now();
    try {
      await session.transport.handleRequest(req, res, body);
    } finally {
      session.inFlight -= 1;
      session.lastSeen = Date.now();
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      log(`HTTP request failed: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) reply(res, 500, 'Internal error');
      else res.end();
    });
  });

  const sweep = setInterval(
    () => {
      const now = Date.now();
      for (const [id, session] of sessions) {
        if (session.inFlight === 0 && now - session.lastSeen > idleMs) {
          log(`closing session ${id.slice(0, 8)}: idle`);
          void session.transport.close();
        }
      }
    },
    Math.min(idleMs, 60_000),
  );
  sweep.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  const shownHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  const url = `http://${shownHost}:${String(address.port)}${MCP_PATH}`;

  return {
    url,
    async close() {
      clearInterval(sweep);
      const ending = [...sessions.values()].map(async ({ transport, done }) => {
        await transport.close();
        await done.catch(() => undefined);
      });
      await Promise.all(ending);
      server.closeAllConnections();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    },
  };
}

function digest(value: string): Buffer {
  // Hashing first gives both sides the same length, which timingSafeEqual requires.
  return createHash('sha256').update(value).digest();
}

function reply(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

class TooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new TooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Keeps the last messages of a session so a client whose stream dropped can reconnect with
 * `Last-Event-ID` and receive what it missed, such as the answer to a call held for approval.
 */
export class MemoryEventStore implements EventStore {
  private readonly events: { id: EventId; stream: StreamId; message: JSONRPCMessage }[] = [];
  private counter = 0;

  constructor(private readonly limit = 1000) {}

  storeEvent(stream: StreamId, message: JSONRPCMessage): Promise<EventId> {
    this.counter += 1;
    const id = `${stream}:${String(this.counter)}`;
    this.events.push({ id, stream, message });
    if (this.events.length > this.limit) this.events.shift();
    return Promise.resolve(id);
  }

  getStreamIdForEventId(id: EventId): Promise<StreamId | undefined> {
    return Promise.resolve(this.events.find((event) => event.id === id)?.stream);
  }

  async replayEventsAfter(
    lastEventId: EventId,
    { send }: { send: (id: EventId, message: JSONRPCMessage) => Promise<void> },
  ): Promise<StreamId> {
    const index = this.events.findIndex((event) => event.id === lastEventId);
    const last = this.events[index];
    if (last === undefined) throw new Error('unknown or expired event ID');
    for (const event of this.events.slice(index + 1)) {
      if (event.stream === last.stream) await send(event.id, event.message);
    }
    return last.stream;
  }
}
