import { Client } from '@modelcontextprotocol/client';
import {
  inputRequired,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  SUPPORTED_PROTOCOL_VERSIONS,
  UriTemplate,
  type ClientCapabilities,
  type InputRequiredResult,
  type RequestOptions,
  type ServerCapabilities,
  type ServerContext,
  type Transport,
} from '@modelcontextprotocol/server';
import { DeclaredArguments } from './destinations.js';
import { SourceLabels } from './sources.js';
import type { PinGate } from './pins.js';
import type { Redactor } from './redactor.js';
import {
  APPROVAL_KEY,
  approvalAnswer,
  approvalRequest,
  ApprovalSeal,
  carriesApproval,
  sameCall,
} from './approvals.js';
import { digestOf, type Audit } from './audit.js';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { ContentKind, ServerPolicy } from './policy.js';
import {
  BLOCKED_ERROR_CODE,
  blockedText,
  blockedToolResult,
  canElicitForm,
  isRecord,
} from './refusals.js';
import { call, type Guard, type Operation } from './session.js';

export interface GatewayServer {
  name: string;
  policy: ServerPolicy;
  /** Starts the server and returns a transport to it. */
  connect: () => Transport;
}

export interface GatewayOptions {
  servers: GatewayServer[];
  guard: Guard;
  pins: PinGate;
  audit: Audit;
  log: (line: string) => void;
  version: string;
  /** Facing the MCP client. */
  upstream: Transport;
  /** Called once the gateway is listening to its client. */
  ready?: () => void;
  /** Takes secrets out of results; without one, results pass as they are. */
  redactor?: Redactor | undefined;
  /**
   * `both` serves clients of the 2026-07-28 revision as well as earlier ones, which the SDK
   * can do over stdio. `legacy` is for the 2025-era HTTP sessions of `--listen` (ADR 0015).
   */
  eras?: 'both' | 'legacy';
  /** Learns which sources are public (ADR 0033); one per process, so that it is asked once. */
  sources?: SourceLabels | undefined;
}

/** Tools and prompts are exposed as "<server>__<name>"; server names cannot contain "_". */
const SEPARATOR = '__';

// The host decides how long it waits. A gateway timeout on top would cut off long-running
// tools, and users still reading an approval question. This is setTimeout's largest delay.
const NO_TIMEOUT = 2_147_483_647;

interface Downstream extends GatewayServer {
  client: Client;
  alive: boolean;
  templates: UriTemplate[] | undefined;
}

/**
 * Runs mcp-moat as one MCP server in front of several. A client normally starts each server
 * separately, so no single proxy sees a whole session; here every call passes through one
 * process and one session guard, and a trifecta that spans servers is caught.
 *
 * Unlike the single-server proxy, this is a protocol endpoint rather than a relay: it answers
 * initialize itself and merges lists, so unknown protocol extensions do not pass through.
 */
export async function runGateway({
  servers,
  guard,
  pins,
  audit,
  log,
  version,
  upstream: upstreamTransport,
  ready: listening,
  redactor,
  eras = 'legacy',
  sources: sourceLabels,
}: GatewayOptions): Promise<void> {
  const exposes = (kind: ContentKind) => servers.some((s) => s.policy.content(kind).exposed);
  const capabilities: ServerCapabilities = { tools: { listChanged: true }, logging: {} };
  if (exposes('prompts')) capabilities.prompts = { listChanged: true };
  if (exposes('resources')) capabilities.resources = { listChanged: true, subscribe: true };
  // The SDK steers servers towards McpServer, which owns the tool registry. A gateway lists
  // and routes tools that live elsewhere, so it needs the low-level Server's raw handlers.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const upstream = new Server(
    { name: 'mcp-moat', version },
    { capabilities, supportedProtocolVersions: ['2026-07-28', ...SUPPORTED_PROTOCOL_VERSIONS] },
  );
  /** Seals the state of the questions mcp-moat asks as `input_required` results. */
  const seal = new ApprovalSeal();
  const declared = new DeclaredArguments(log);
  const sources = sourceLabels ?? new SourceLabels();
  // Set by the first request of a 2026-07-28 client. That revision has no push channel: what
  // servers send on their own (log messages, questions) cannot be passed on.
  let modern = false;

  const notify = (sending: Promise<void>) => {
    sending.catch((error: unknown) => {
      log(`could not notify the client: ${String(error)}`);
    });
  };

  const downstream = new Map<string, Downstream>();
  // Set once the client has gone, so servers closed on purpose are not reported as lost.
  let stopping = false;
  const live = () => [...downstream.values()].filter((d) => d.alive);

  // Servers start once the client has said what it supports, so each can be offered the same
  // capabilities (elicitation, roots, sampling where allowed). A 2025 client says so in
  // initialize. A 2026-07-28 client has no handshake, and nothing can be relayed to it
  // unasked, so its servers start at its first request and are offered nothing.
  let connecting: Promise<void> | undefined;
  const startServers = (host: ClientCapabilities) => (connecting ??= connectAll(host));
  let markInitialized!: () => void;
  const initialized = new Promise<void>((resolve) => (markInitialized = resolve));
  upstream.oninitialized = () => {
    markInitialized();
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- 2025 handshake
    void startServers(upstream.getClientCapabilities() ?? {});
  };
  async function started(ctx: ServerContext) {
    if (ctx.mcpReq.envelope !== undefined) {
      modern = true;
      return startServers({});
    }
    await initialized;
    return connecting;
  }

  // The 2025 revision's capabilities, roots and logging use APIs v2 marks deprecated, because
  // 2026-07-28 replaces them; the gateway uses them only for 2025 clients.
  async function connectAll(host: ClientCapabilities) {
    await Promise.all(
      servers.map(async (server) => {
        const offered = offeredCapabilities(host, server.policy);
        const client = new Client({ name: 'mcp-moat', version }, { capabilities: offered });
        const entry: Downstream = { ...server, client, alive: false, templates: undefined };
        wire(entry, offered);
        try {
          await client.connect(server.connect());
          entry.alive = true;
          downstream.set(server.name, entry);
        } catch (error) {
          log(`server "${server.name}" did not start: ${messageOf(error)}`);
          await client.close().catch(() => undefined);
        }
      }),
    );
  }

  /** Relays what a server sends on its own: requests for the user, and notifications. */
  function wire({ name, client, policy }: Downstream, offered: ClientCapabilities) {
    const relayed = (ctx: { mcpReq: { signal: AbortSignal } }): RequestOptions => ({
      signal: ctx.mcpReq.signal,
      timeout: NO_TIMEOUT,
    });
    if (offered.elicitation) {
      client.setRequestHandler('elicitation/create', (request, ctx) =>
        upstream.request(
          {
            method: 'elicitation/create',
            // The user only sees mcp-moat as the server, so say which one is asking.
            params: { ...request.params, message: `${name}: ${request.params.message}` },
          },
          relayed(ctx),
        ),
      );
    }
    if (offered.sampling) {
      client.setRequestHandler('sampling/createMessage', (request, ctx) =>
        upstream.request(
          { method: 'sampling/createMessage', params: request.params },
          relayed(ctx),
        ),
      );
    }
    if (offered.roots) {
      client.setRequestHandler('roots/list', (request, ctx) =>
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- 2025 only, see connectAll
        upstream.listRoots(request.params, relayed(ctx)),
      );
    }
    client.setNotificationHandler('notifications/tools/list_changed', () => {
      notify(upstream.sendToolListChanged());
    });
    if (policy.content('prompts').exposed) {
      client.setNotificationHandler('notifications/prompts/list_changed', () => {
        notify(upstream.sendPromptListChanged());
      });
    }
    if (policy.content('resources').exposed) {
      client.setNotificationHandler('notifications/resources/list_changed', () => {
        notify(upstream.sendResourceListChanged());
      });
      client.setNotificationHandler('notifications/resources/updated', (notification) => {
        notify(upstream.sendResourceUpdated(notification.params));
      });
    }
    client.setNotificationHandler('notifications/message', (notification) => {
      if (modern) return;
      const { logger } = notification.params;
      const params = secretsOut(name, 'log message', notification.params);
      notify(
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- 2025 only, see connectAll
        upstream.sendLoggingMessage({
          ...params,
          logger: logger === undefined ? name : `${name}/${logger}`,
        }),
      );
    });
    client.onerror = (error) => {
      log(`server "${name}": ${error.message}`);
    };
    client.onclose = () => {
      const entry = downstream.get(name);
      if (!entry?.alive || stopping) return;
      entry.alive = false;
      log(`server "${name}" closed; its tools are gone`);
      notify(upstream.sendToolListChanged());
    };
  }

  /** A value from a server with its secrets taken out, unless the server is exempt. */
  function secretsOut<T>(server: string, operation: string, value: T): T {
    const policy = downstream.get(server)?.policy;
    if (redactor === undefined || policy?.checksSecrets === false) return value;
    return redactor.apply(server, operation, value);
  }

  /** The answer to a forwarded request, with secrets taken out of it, error or not. */
  async function answered<T>(server: string, operation: string, pending: Promise<T>): Promise<T> {
    try {
      return secretsOut(server, operation, await pending);
    } catch (error) {
      if (!(error instanceof ProtocolError)) throw error;
      // An error can carry what the call read as well as a result can.
      const safe = secretsOut(server, operation, { message: error.message, data: error.data });
      if (safe.message === error.message && safe.data === error.data) throw error;
      throw ProtocolError.fromError(error.code, safe.message, safe.data);
    }
  }

  /** Request options that carry cancellation and progress from the client to a server. */
  const relayRequest = (ctx: ServerContext): RequestOptions => {
    const { signal } = ctx.mcpReq;
    const token = ctx.mcpReq._meta?.progressToken;
    if (token === undefined) return { signal, timeout: NO_TIMEOUT };
    return {
      signal,
      timeout: NO_TIMEOUT,
      onprogress: (progress) => {
        notify(
          ctx.mcpReq.notify({
            method: 'notifications/progress',
            params: { ...progress, progressToken: token },
          }),
        );
      },
    };
  };

  /**
   * Applies the session guard. Returns a reason to refuse, or the `input_required` result
   * that asks the user in ask mode, or undefined to forward. A 2025 client gets the question
   * as an ordinary elicitation request, which the SDK makes of the same result (ADR 0015).
   */
  function admit(
    operation: Operation,
    ctx: ServerContext,
  ): string | InputRequiredResult | undefined {
    const state: unknown = ctx.mcpReq.requestState();
    const answers = ctx.mcpReq.inputResponses;
    let admission;
    if (carriesApproval({ requestState: state, inputResponses: answers })) {
      const opened = seal.open(state);
      const problem =
        'problem' in opened
          ? opened.problem
          : sameCall(opened.state, operation.name, operation.args)
            ? undefined
            : 'its approval was given for a different call';
      if (problem !== undefined || 'problem' in opened) {
        const reason = `the approval could not be used: ${problem ?? 'unknown'}`;
        log(`blocked: ${reason}`);
        audit.record(call(operation, { decision: 'refused', by: 'session', reason }));
        return reason;
      }
      admission = guard.admitAnswered(operation, opened.state.reason, approvalAnswer(answers));
    } else {
      admission = guard.admit(operation);
    }
    if (admission.kind === 'forward') return undefined;
    const { reason } = admission;
    if (admission.kind === 'refuse') return reason;
    // The SDK types the 2026-07-28 envelope as an empty object; its keys are the wire's.
    const envelope: unknown = ctx.mcpReq.envelope;
    const capabilities = modern
      ? isRecord(envelope)
        ? envelope['io.modelcontextprotocol/clientCapabilities']
        : undefined
      : // eslint-disable-next-line @typescript-eslint/no-deprecated -- 2025 handshake
        upstream.getClientCapabilities();
    if (!canElicitForm(capabilities)) {
      const why = 'the client cannot ask the user (no elicitation support)';
      guard.declined(operation, reason, why);
      return `${reason}; ${why}`;
    }
    return inputRequired({
      inputRequests: { [APPROVAL_KEY]: approvalRequest(admission.question, admission.remember) },
      requestState: seal.mint({
        operation: operation.name,
        args: digestOf(operation.args ?? {}),
        reason,
      }),
    });
  }

  /** Finds the server behind a "<server>__<name>" tool or prompt name. */
  function route(qualified: string, what: string): { entry: Downstream; name: string } {
    const at = qualified.indexOf(SEPARATOR);
    const entry = at > 0 ? downstream.get(qualified.slice(0, at)) : undefined;
    if (!entry)
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown ${what}: ${qualified}`);
    if (!entry.alive) {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Server "${entry.name}" is not running`,
      );
    }
    return { entry, name: qualified.slice(at + SEPARATOR.length) };
  }

  /** Counts the descriptions in a list the client is about to receive, where untrusted. */
  function described(found: { entry: Downstream }[]) {
    for (const entry of new Set(found.map(({ entry }) => entry))) {
      if (entry.policy.untrustedDescriptions) {
        guard.observe({
          name: `${entry.name} descriptions`,
          labels: new Set(['untrusted']),
          server: entry.name,
        });
      }
    }
  }

  /** Lists something from every live server that offers it, one failing server aside. */
  async function gather<P extends { nextCursor?: string | undefined }, T>(
    offers: (entry: Downstream) => boolean,
    list: (entry: Downstream, cursor: string | undefined) => Promise<P>,
    items: (page: P) => T[],
  ): Promise<{ entry: Downstream; item: T }[]> {
    const perServer = await Promise.all(
      live()
        .filter(offers)
        .map(async (entry) => {
          try {
            const all: T[] = [];
            const seen = new Set<string>();
            let cursor: string | undefined;
            do {
              const page = await list(entry, cursor);
              all.push(...items(page));
              cursor = page.nextCursor;
              // A server that repeats a cursor would otherwise keep the gateway looping.
              if (cursor !== undefined && seen.has(cursor)) break;
              if (cursor !== undefined) seen.add(cursor);
            } while (cursor !== undefined);
            return all.map((item) => ({ entry, item }));
          } catch (error) {
            log(`server "${entry.name}" could not be listed: ${messageOf(error)}`);
            return [];
          }
        }),
    );
    return perServer.flat();
  }

  const serverOffers = (key: keyof ServerCapabilities) => (entry: Downstream) =>
    entry.client.getServerCapabilities()?.[key] !== undefined;
  const contentOffered = (kind: ContentKind) => (entry: Downstream) =>
    entry.policy.content(kind).exposed && serverOffers(kind)(entry);

  upstream.setRequestHandler('tools/list', async (_request, ctx) => {
    await started(ctx);
    const found = await gather(
      serverOffers('tools'),
      (entry, cursor) => entry.client.listTools({ cursor }, { timeout: NO_TIMEOUT }),
      (page) => page.tools,
    );
    // Pins cover everything a server lists, so allowing a tool later needs no new pin.
    const exposed = [...new Set(found.map(({ entry }) => entry))].flatMap((entry) =>
      pins
        .filter(
          entry.name,
          entry.policy.pinning,
          found.filter((f) => f.entry === entry).map(({ item }) => item),
        )
        .filter((item) => entry.policy.exposesTool(item.name))
        .map((item) => ({ entry, item })),
    );
    described(exposed);
    for (const { entry, item } of exposed) declared.note(entry.name, item, entry.policy);
    return {
      tools: exposed.map(({ entry, item }) => ({
        ...item,
        name: entry.name + SEPARATOR + item.name,
      })),
    };
  });

  upstream.setRequestHandler('tools/call', async (request, ctx) => {
    await started(ctx);
    const { entry, name } = route(request.params.name, 'tool');
    const args = request.params.arguments ?? {};
    const operation = {
      name: request.params.name,
      labels: await sources.labels(entry.policy, name, args, declared.declaredOf(entry.name, name)),
      server: entry.name,
      args,
      destination: declared.destination(entry.name, name, args, entry.policy),
    };
    const decision = entry.policy.checkCall(name, args);
    const changed = decision.allowed ? pins.refusal(entry.name, name) : undefined;
    const refused = !decision.allowed
      ? { by: 'policy' as const, reason: decision.reason }
      : changed !== undefined
        ? { by: 'pin' as const, reason: changed }
        : undefined;
    if (refused !== undefined) {
      log(`blocked: ${refused.reason}`);
      audit.record(call(operation, { decision: 'refused', ...refused }));
      return blockedToolResult(refused.reason);
    }
    const refusal = admit(operation, ctx);
    if (typeof refusal === 'string') return blockedToolResult(refusal);
    if (refusal !== undefined) return refusal;
    return answered(
      entry.name,
      request.params.name,
      entry.client.request(
        { method: 'tools/call', params: forwardedParams(request.params, { name }) },
        relayRequest(ctx),
      ),
    );
  });

  if (capabilities.prompts) {
    upstream.setRequestHandler('prompts/list', async (_request, ctx) => {
      await started(ctx);
      const found = await gather(
        contentOffered('prompts'),
        (entry, cursor) => entry.client.listPrompts({ cursor }, { timeout: NO_TIMEOUT }),
        (page) => page.prompts,
      );
      described(found);
      return {
        prompts: found.map(({ entry, item }) => ({
          ...item,
          name: entry.name + SEPARATOR + item.name,
        })),
      };
    });

    upstream.setRequestHandler('prompts/get', async (request, ctx) => {
      await started(ctx);
      const { entry, name } = route(request.params.name, 'prompt');
      const { exposed, labels } = entry.policy.content('prompts');
      if (!exposed)
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Unknown prompt: ${name}`);
      const operation = {
        name: `prompt ${request.params.name}`,
        labels,
        server: entry.name,
        args: request.params.arguments,
      };
      const refusal = admit(operation, ctx);
      if (typeof refusal === 'string') {
        throw new ProtocolError(BLOCKED_ERROR_CODE, blockedText(refusal));
      }
      if (refusal !== undefined) return refusal;
      return answered(
        entry.name,
        operation.name,
        entry.client.getPrompt(forwardedParams(request.params, { name }), relayRequest(ctx)),
      );
    });
  }

  if (capabilities.resources) {
    // Resource URIs are not prefixed (clients and servers recognise schemes such as file://),
    // so reads are routed by which server listed the URI or has a template that matches it.
    const listedBy = new Map<string, Set<string>>();

    const listResources = async () => {
      const found = await gather(
        contentOffered('resources'),
        (entry, cursor) => entry.client.listResources({ cursor }, { timeout: NO_TIMEOUT }),
        (page) => page.resources,
      );
      listedBy.clear();
      for (const { entry, item } of found) {
        const owners = listedBy.get(item.uri) ?? new Set();
        listedBy.set(item.uri, owners.add(entry.name));
      }
      return found;
    };

    const listTemplates = async () => {
      const found = await gather(
        contentOffered('resources'),
        (entry, cursor) => entry.client.listResourceTemplates({ cursor }, { timeout: NO_TIMEOUT }),
        (page) => page.resourceTemplates,
      );
      for (const entry of live()) entry.templates = [];
      for (const { entry, item } of found) entry.templates?.push(new UriTemplate(item.uriTemplate));
      return found;
    };

    const owners = (uri: string) =>
      live().filter(
        (entry) =>
          contentOffered('resources')(entry) &&
          (listedBy.get(uri)?.has(entry.name) === true ||
            entry.templates?.some((template) => template.match(uri) !== null) === true),
      );

    const ownerOf = async (uri: string): Promise<Downstream> => {
      let candidates = owners(uri);
      if (candidates.length === 0) {
        // The client may know the URI from a tool result rather than a listing.
        await Promise.all([listResources(), listTemplates()]);
        candidates = owners(uri);
      }
      const [only, ...others] = candidates;
      if (!only)
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, `No server offers ${uri}`);
      if (others.length > 0) {
        const names = candidates.map((c) => c.name).join(', ');
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `Several servers offer ${uri}: ${names}`,
        );
      }
      return only;
    };

    upstream.setRequestHandler('resources/list', async (_request, ctx) => {
      await started(ctx);
      const found = await listResources();
      described(found);
      return { resources: found.map(({ item }) => item) };
    });

    upstream.setRequestHandler('resources/templates/list', async (_request, ctx) => {
      await started(ctx);
      const found = await listTemplates();
      described(found);
      return { resourceTemplates: found.map(({ item }) => item) };
    });

    upstream.setRequestHandler('resources/read', async (request, ctx) => {
      await started(ctx);
      const entry = await ownerOf(request.params.uri);
      const { labels } = entry.policy.content('resources');
      const operation = { name: `resource ${request.params.uri}`, labels, server: entry.name };
      const refusal = admit(operation, ctx);
      if (typeof refusal === 'string') {
        throw new ProtocolError(BLOCKED_ERROR_CODE, blockedText(refusal));
      }
      if (refusal !== undefined) return refusal;
      return answered(
        entry.name,
        operation.name,
        entry.client.readResource(forwardedParams(request.params, {}), relayRequest(ctx)),
      );
    });

    upstream.setRequestHandler('resources/subscribe', async (request, ctx) => {
      await started(ctx);
      const entry = await ownerOf(request.params.uri);
      return entry.client.subscribeResource(request.params, relayRequest(ctx));
    });

    upstream.setRequestHandler('resources/unsubscribe', async (request, ctx) => {
      await started(ctx);
      const entry = await ownerOf(request.params.uri);
      return entry.client.unsubscribeResource(request.params, relayRequest(ctx));
    });
  }

  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => (resolveDone = resolve));
  const finish = () => {
    if (stopping) return;
    stopping = true;
    void (connecting ?? Promise.resolve())
      .then(() => Promise.allSettled([...downstream.values()].map((d) => d.client.close())))
      .then(() => {
        resolveDone();
      });
  };
  upstream.onclose = finish;
  if (eras === 'both') {
    // The SDK reads the opening exchange to settle which revision the client speaks.
    serveStdio(() => upstream, {
      transport: upstreamTransport,
      onerror: (error) => {
        log(`client side: ${error.message}`);
      },
    });
    // The SDK closes the gateway's server when the client goes, but only once the client has
    // said something; one that leaves without a word must end the session too.
    const sdkClose = upstreamTransport.onclose;
    upstreamTransport.onclose = () => {
      sdkClose?.();
      finish();
    };
  } else {
    await upstream.connect(upstreamTransport);
  }
  listening?.();
  return done;
}

/** What the gateway offers a server: what the client offered, less what the policy denies. */
function offeredCapabilities(host: ClientCapabilities, policy: ServerPolicy): ClientCapabilities {
  const offered: ClientCapabilities = {};
  if (host.roots) offered.roots = host.roots;
  if (host.elicitation) offered.elicitation = host.elicitation;
  if (host.sampling && policy.allowsSampling) offered.sampling = host.sampling;
  return offered;
}

/**
 * Request params as the server should see them. The progress token is dropped because the SDK
 * sets its own for the downstream request, and `task` because the gateway does not offer tasks.
 */
function forwardedParams<P extends { _meta?: object | undefined }>(
  params: P,
  overrides: Partial<P>,
): P {
  const copy: Record<string, unknown> = { ...params, ...overrides };
  delete copy.task;
  if (params._meta) {
    copy._meta = Object.fromEntries(
      Object.entries(params._meta).filter(([key]) => key !== 'progressToken'),
    );
  }
  return copy as P;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
