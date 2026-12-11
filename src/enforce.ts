import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type RequestId,
} from '@modelcontextprotocol/sdk/types.js';
import type { PinGate } from './pins.js';
import type { ContentKind, ServerPolicy } from './policy.js';
import type { InterceptorFactory, ProxyIO, Verdict } from './proxy.js';
import {
  BLOCKED_ERROR_CODE,
  blockedText,
  blockedToolResult,
  canElicitForm,
  isRecord,
} from './refusals.js';
import { approvalQuestion, type Guard, type Operation } from './session.js';

export interface EnforcerOptions {
  /** The server's name in the config, which its pins are kept under. */
  server: string;
  policy: ServerPolicy;
  guard: Guard;
  pins: PinGate;
  log: (line: string) => void;
}

/**
 * Applies a server's policy and the session guard to the message stream of one proxied
 * server. Refused requests are answered here and never reach the server.
 */
export function enforcer(options: EnforcerOptions): InterceptorFactory {
  return (io) => new Enforcer(options, io);
}

type Reply = (reason: string) => JSONRPCMessage;

class Enforcer {
  // Ids of client requests whose answers need rewriting. Ids are only unique per direction, so
  // these never mix with requests the server sends.
  private readonly pendingToolLists = new Set<RequestId>();
  private readonly pendingCapabilities = new Set<RequestId>();
  /** Questions mcp-moat put to the user, by the id of the elicitation request. */
  private readonly questions = new Map<string, (answer: JSONRPCMessage) => void>();
  /** Client requests held for the user's answer, with how to abandon each. */
  private readonly held = new Map<RequestId, () => void>();
  private clientCanAsk = false;

  private readonly server: string;
  private readonly policy: ServerPolicy;
  private readonly guard: Guard;
  private readonly pins: PinGate;
  private readonly log: (line: string) => void;

  constructor(
    { server, policy, guard, pins, log }: EnforcerOptions,
    private readonly io: ProxyIO,
  ) {
    this.server = server;
    this.policy = policy;
    this.guard = guard;
    this.pins = pins;
    this.log = log;
  }

  fromClient(message: JSONRPCMessage): Verdict | Promise<Verdict> {
    if (!('method' in message)) {
      const answer = typeof message.id === 'string' ? this.questions.get(message.id) : undefined;
      if (answer === undefined || typeof message.id !== 'string') return { forward: message };
      this.questions.delete(message.id);
      answer(message);
      return { drop: true };
    }
    if (!('id' in message)) {
      if (message.method === 'notifications/cancelled') {
        // The held request never reached the server, so the cancellation is ours to handle.
        const id = message.params?.requestId;
        const abandon = isRequestId(id) ? this.held.get(id) : undefined;
        if (abandon) {
          abandon();
          return { drop: true };
        }
      }
      return { forward: message };
    }
    return this.fromClientRequest(message);
  }

  fromServer(message: JSONRPCMessage): Verdict {
    if ('method' in message && 'id' in message) {
      if (message.method === 'sampling/createMessage' && !this.policy.allowsSampling) {
        this.log('blocked: a sampling request from the server');
        return {
          reply: errorReply(message.id, ErrorCode.MethodNotFound, 'sampling is turned off'),
        };
      }
      return { forward: message };
    }
    if ('method' in message) {
      const kind = contentKindOf(message.method.replace(/^notifications\//, ''));
      if (kind && !this.policy.content(kind).exposed) return { drop: true };
      return { forward: message };
    }
    if (message.id === undefined || !('result' in message)) return { forward: message };

    if (this.pendingToolLists.delete(message.id)) {
      const tools = message.result.tools;
      if (!Array.isArray(tools)) return { forward: message };
      const named = tools.filter(
        (tool: unknown): tool is { name: string } =>
          isRecord(tool) && typeof tool.name === 'string',
      );
      // Pins cover everything the server lists, so allowing a tool later needs no new pin.
      const exposed = this.pins
        .filter(this.server, this.policy.pinning, named)
        .filter((tool) => this.policy.exposesTool(tool.name));
      return { forward: { ...message, result: { ...message.result, tools: exposed } } };
    }

    if (this.pendingCapabilities.delete(message.id)) {
      if (this.policy.untrustedDescriptions) {
        // From here on the server's instructions and descriptions can reach the model.
        this.guard.observe({ name: 'server descriptions', labels: new Set(['untrusted']) });
      }
      // Hide what the policy turned off, so a well-behaved client never asks for it.
      const capabilities = message.result.capabilities;
      if (!isRecord(capabilities)) return { forward: message };
      const kept = Object.fromEntries(
        Object.entries(capabilities).filter(
          ([key]) =>
            !(key === 'resources' || key === 'prompts') || this.policy.content(key).exposed,
        ),
      );
      return { forward: { ...message, result: { ...message.result, capabilities: kept } } };
    }

    return { forward: message };
  }

  private fromClientRequest(request: JSONRPCRequest): Verdict | Promise<Verdict> {
    const params = request.params ?? {};
    switch (request.method) {
      case 'initialize': {
        this.pendingCapabilities.add(request.id);
        const capabilities = params.capabilities;
        this.clientCanAsk = canElicitForm(capabilities);
        if (
          this.policy.allowsSampling ||
          !isRecord(capabilities) ||
          !('sampling' in capabilities)
        ) {
          return { forward: request };
        }
        // Without the capability a well-behaved server never sends sampling requests; ones it
        // sends anyway are refused in fromServer.
        const rest = Object.fromEntries(
          Object.entries(capabilities).filter(([key]) => key !== 'sampling'),
        );
        return { forward: { ...request, params: { ...params, capabilities: rest } } };
      }
      case 'server/discover':
        this.pendingCapabilities.add(request.id);
        return { forward: request };
      case 'tools/list':
        this.pendingToolLists.add(request.id);
        return { forward: request };
      case 'tools/call':
        return this.toolCall(request);
    }

    const kind = contentKindOf(request.method);
    if (kind === undefined) return { forward: request };
    const { exposed, labels } = this.policy.content(kind);
    if (!exposed) {
      return {
        reply: errorReply(
          request.id,
          ErrorCode.MethodNotFound,
          `${kind} are turned off for this server by mcp-moat policy`,
        ),
      };
    }
    const refuse = (reason: string) =>
      errorReply(request.id, BLOCKED_ERROR_CODE, blockedText(reason));
    if (request.method === 'resources/read') {
      if (typeof params.uri !== 'string') return { reply: refuse('resources/read without a URI') };
      return this.guarded(request, { name: `resource ${params.uri}`, labels }, refuse);
    }
    if (request.method === 'prompts/get') {
      if (typeof params.name !== 'string') return { reply: refuse('prompts/get without a name') };
      return this.guarded(request, { name: `prompt ${params.name}`, labels }, refuse);
    }
    return { forward: request };
  }

  private toolCall(request: JSONRPCRequest): Verdict | Promise<Verdict> {
    const params = request.params ?? {};
    const { name } = params;
    const args = params.arguments ?? {};
    const refuse = (reason: string) => resultReply(request.id, blockedToolResult(reason));
    const decision =
      typeof name !== 'string'
        ? { allowed: false as const, reason: 'tools/call without a tool name' }
        : !isRecord(args)
          ? { allowed: false as const, reason: `arguments of "${name}" are not an object` }
          : this.policy.checkCall(name, args);
    const changed = typeof name === 'string' ? this.pins.refusal(this.server, name) : undefined;
    if (decision.allowed && changed !== undefined) {
      this.log(`blocked: ${changed}`);
      return { reply: refuse(changed) };
    }
    if (!decision.allowed) {
      this.log(`blocked: ${decision.reason}`);
      return { reply: refuse(decision.reason) };
    }
    return this.guarded(
      request,
      { name: String(name), labels: this.policy.labelsOf(String(name)) },
      refuse,
    );
  }

  private guarded(
    request: JSONRPCRequest,
    operation: Operation,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    const admission = this.guard.admit(operation);
    switch (admission.kind) {
      case 'forward':
        return { forward: request };
      case 'refuse':
        return { reply: refuse(admission.reason) };
      case 'ask':
        return this.ask(request, operation, admission.reason, refuse);
    }
  }

  /**
   * Holds the request and asks the user through an elicitation request of mcp-moat's own. The
   * answer comes back as a response from the client, which `fromClient` routes here by id.
   */
  private ask(
    request: JSONRPCRequest,
    operation: Operation,
    reason: string,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    if (!this.clientCanAsk) {
      const why = 'the client cannot ask the user (no elicitation support)';
      this.guard.declined(reason, why);
      return { reply: refuse(`${reason}; ${why}`) };
    }
    // A random id: the server shares this id space towards the client, and must not be able
    // to answer for the user by guessing it.
    const questionId = `mcp-moat-${randomUUID()}`;
    return new Promise<Verdict>((resolve) => {
      this.held.set(request.id, () => {
        this.held.delete(request.id);
        this.questions.delete(questionId);
        this.guard.declined(reason, 'the call was cancelled');
        this.io.send('client', {
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: {
            requestId: questionId,
            reason: 'the call waiting for this answer was cancelled',
          },
        });
        // A cancelled request gets no response.
        resolve({ drop: true });
      });
      this.questions.set(questionId, (answer) => {
        this.held.delete(request.id);
        if ('result' in answer && answer.result.action === 'accept') {
          this.guard.approved(operation, reason);
          resolve({ forward: request });
          return;
        }
        const why =
          'error' in answer
            ? `the user could not be asked (${answer.error.message})`
            : 'declined by the user';
        this.guard.declined(reason, why);
        resolve({ reply: refuse(`${reason}; ${why}`) });
      });
      this.io.send('client', {
        jsonrpc: '2.0',
        id: questionId,
        method: 'elicitation/create',
        params: {
          message: approvalQuestion(reason),
          requestedSchema: { type: 'object', properties: {} },
        },
      });
    });
  }
}

function contentKindOf(method: string): ContentKind | undefined {
  if (method.startsWith('resources/')) return 'resources';
  if (method.startsWith('prompts/')) return 'prompts';
  return undefined;
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || typeof value === 'number';
}

function resultReply(id: RequestId, result: Record<string, unknown>): JSONRPCMessage {
  return { jsonrpc: '2.0', id, result };
}

function errorReply(id: RequestId, code: number, message: string): JSONRPCMessage {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
