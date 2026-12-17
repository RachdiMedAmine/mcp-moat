import { randomUUID } from 'node:crypto';
import {
  ProtocolErrorCode,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type RequestId,
} from '@modelcontextprotocol/server';
import {
  APPROVAL_KEY,
  approvalAnswer,
  approvalRequest,
  ApprovalSeal,
  carriesApproval,
  modernCapabilities,
  sameCall,
  type ApprovalState,
} from './approvals.js';
import { digestOf, type Audit } from './audit.js';
import { DeclaredArguments } from './destinations.js';
import type { PinGate } from './pins.js';
import type { Label } from './config.js';
import type { CallDecision, ContentKind, ServerPolicy } from './policy.js';
import type { InterceptorFactory, ProxyIO, Verdict } from './proxy.js';
import { answerOf, approvalForm } from './question.js';
import type { Redactor } from './redactor.js';
import { SourceLabels } from './sources.js';
import {
  BLOCKED_ERROR_CODE,
  blockedText,
  blockedToolResult,
  canElicitForm,
  isRecord,
} from './refusals.js';
import { call, type Admission, type Guard, type Operation } from './session.js';

export interface EnforcerOptions {
  /** The server's name in the config, which its pins are kept under. */
  server: string;
  policy: ServerPolicy;
  guard: Guard;
  pins: PinGate;
  audit: Audit;
  log: (line: string) => void;
  /** Takes secrets out of results; without one, results pass as they are. */
  redactor?: Redactor | undefined;
  /** Learns which sources are public (ADR 0033). */
  sources?: SourceLabels | undefined;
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
  /** Forwarded calls, reads and prompts whose answers are checked for secrets, by name. */
  private readonly pendingContent = new Map<RequestId, string>();
  /** Questions mcp-moat put to the user, by the id of the elicitation request. */
  private readonly questions = new Map<string, (answer: JSONRPCMessage) => void>();
  /** Client requests held for the user's answer, with how to abandon each. */
  private readonly held = new Map<RequestId, () => void>();
  private clientCanAsk = false;
  /** Seals the state of questions put to 2026-07-28 clients as `input_required` results. */
  private readonly seal = new ApprovalSeal();
  /** Calls forwarded with the user's approval, whose server may still ask for input. */
  private readonly declared: DeclaredArguments;
  private readonly approvedCalls = new Map<RequestId, ApprovalState>();

  private readonly server: string;
  private readonly policy: ServerPolicy;
  private readonly guard: Guard;
  private readonly pins: PinGate;
  private readonly audit: Audit;
  private readonly log: (line: string) => void;
  private readonly redactor: Redactor | undefined;
  private readonly sources: SourceLabels;

  constructor(
    { server, policy, guard, pins, audit, log, redactor, sources }: EnforcerOptions,
    private readonly io: ProxyIO,
  ) {
    this.server = server;
    this.policy = policy;
    this.guard = guard;
    this.pins = pins;
    this.declared = new DeclaredArguments(log);
    this.audit = audit;
    this.log = log;
    this.redactor = redactor;
    this.sources = sources ?? new SourceLabels();
  }

  /** Secrets out of a value from the server, unless the policy exempts it. */
  private redact<T>(operation: string, value: T): T {
    if (this.redactor === undefined || !this.policy.checksSecrets) return value;
    return this.redactor.apply(this.server, operation, value);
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
          reply: errorReply(message.id, ProtocolErrorCode.MethodNotFound, 'sampling is turned off'),
        };
      }
      return { forward: message };
    }
    if ('method' in message) {
      const kind = contentKindOf(message.method.replace(/^notifications\//, ''));
      if (kind && !this.policy.content(kind).exposed) return { drop: true };
      if (message.method === 'notifications/message') {
        return { forward: { ...message, params: this.redact('log message', message.params) } };
      }
      return { forward: message };
    }
    if (message.id === undefined) return { forward: message };

    const content = this.pendingContent.get(message.id);
    if (content !== undefined) {
      this.pendingContent.delete(message.id);
      const approved = this.approvedCalls.get(message.id);
      this.approvedCalls.delete(message.id);
      // An error can carry what the call read as well as a result can.
      if (!('result' in message)) {
        return { forward: { ...message, error: this.redact(content, message.error) } };
      }
      const result = this.redact(content, message.result);
      if (approved === undefined || result.resultType !== 'input_required') {
        return { forward: { ...message, result } };
      }
      // The server asks for input of its own on a call the user approved. Its state is sealed
      // inside mcp-moat's, so the client's next round is known to continue that call.
      const continued: ApprovalState = {
        operation: approved.operation,
        args: approved.args,
        reason: approved.reason,
        approved: true,
        ...('requestState' in result ? { inner: { requestState: result.requestState } } : {}),
      };
      return {
        forward: { ...message, result: { ...result, requestState: this.seal.mint(continued) } },
      };
    }
    if (!('result' in message)) return { forward: message };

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
      for (const tool of exposed) this.declared.note(this.server, tool, this.policy);
      return { forward: { ...message, result: { ...message.result, tools: exposed } } };
    }

    if (this.pendingCapabilities.delete(message.id)) {
      if (this.policy.untrustedDescriptions) {
        // From here on the server's instructions and descriptions can reach the model.
        this.guard.observe({
          name: 'server descriptions',
          labels: new Set(['untrusted']),
          server: this.server,
        });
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
      this.audit.record({
        event: 'call',
        server: this.server,
        operation: request.method,
        decision: 'refused',
        by: 'policy',
        reason: `${kind} are turned off`,
      });
      return {
        reply: errorReply(
          request.id,
          ProtocolErrorCode.MethodNotFound,
          `${kind} are turned off for this server by mcp-moat policy`,
        ),
      };
    }
    const refuse = (reason: string) =>
      errorReply(request.id, BLOCKED_ERROR_CODE, blockedText(reason));
    if (request.method === 'resources/read') {
      if (typeof params.uri !== 'string') return { reply: refuse('resources/read without a URI') };
      const operation = { name: `resource ${params.uri}`, labels, server: this.server };
      return this.guarded(request, operation, refuse);
    }
    if (request.method === 'prompts/get') {
      if (typeof params.name !== 'string') return { reply: refuse('prompts/get without a name') };
      const operation = {
        name: `prompt ${params.name}`,
        labels,
        server: this.server,
        args: params.arguments,
      };
      return this.guarded(request, operation, refuse);
    }
    return { forward: request };
  }

  private toolCall(request: JSONRPCRequest): Verdict | Promise<Verdict> {
    const params = request.params ?? {};
    const { name } = params;
    const args = params.arguments ?? {};
    // A 2026-07-28 client requires every result to say what kind it is.
    const kind = modernCapabilities(params) === undefined ? {} : { resultType: 'complete' };
    const refuse = (reason: string) =>
      resultReply(request.id, { ...blockedToolResult(reason), ...kind });
    const decision =
      typeof name !== 'string'
        ? { allowed: false as const, reason: 'tools/call without a tool name' }
        : !isRecord(args)
          ? { allowed: false as const, reason: `arguments of "${name}" are not an object` }
          : this.policy.checkCall(name, args);
    const labels = this.policy.labelsOf(String(name));
    // A read from a source that may be public waits to learn whether it is (ADR 0033).
    if (decision.allowed && typeof name === 'string' && isRecord(args) && labels.has('private')) {
      const declared = this.declared.declaredOf(this.server, name);
      if (this.policy.sourcesOf(name) !== undefined) {
        return this.sources
          .labels(this.policy, name, args, declared)
          .then((found) => this.judgeCall(request, decision, found, refuse));
      }
    }
    return this.judgeCall(request, decision, labels, refuse);
  }

  private judgeCall(
    request: JSONRPCRequest,
    decision: CallDecision,
    labels: ReadonlySet<Label>,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    const params = request.params ?? {};
    const { name } = params;
    const args = params.arguments ?? {};
    const operation: Operation = {
      name: String(name),
      labels,
      server: this.server,
      args,
      destination: isRecord(args)
        ? this.declared.destination(this.server, String(name), args, this.policy)
        : undefined,
    };
    const changed = typeof name === 'string' ? this.pins.refusal(this.server, name) : undefined;
    const refusal = !decision.allowed
      ? { by: 'policy' as const, reason: decision.reason }
      : changed !== undefined
        ? { by: 'pin' as const, reason: changed }
        : undefined;
    if (refusal !== undefined) {
      this.log(`blocked: ${refusal.reason}`);
      this.audit.record(call(operation, { decision: 'refused', ...refusal }));
      return { reply: refuse(refusal.reason) };
    }
    return this.guarded(request, operation, refuse);
  }

  private guarded(
    request: JSONRPCRequest,
    operation: Operation,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    const track = (verdict: Verdict) => {
      if ('forward' in verdict) this.pendingContent.set(request.id, operation.name);
      return verdict;
    };
    const verdict = this.admitted(request, operation, refuse);
    return verdict instanceof Promise ? verdict.then(track) : track(verdict);
  }

  private admitted(
    request: JSONRPCRequest,
    operation: Operation,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    const params = request.params ?? {};
    let admission;
    let forwarded = request;
    if (carriesApproval(params)) {
      // A retry answering mcp-moat's own question (ADR 0015).
      const opened = this.seal.open(params.requestState);
      const problem =
        'problem' in opened
          ? opened.problem
          : sameCall(opened.state, operation.name, operation.args)
            ? undefined
            : 'its approval was given for a different call';
      if (problem !== undefined || 'problem' in opened) {
        const reason = `the approval could not be used: ${problem ?? 'unknown'}`;
        this.log(`blocked: ${reason}`);
        this.audit.record(call(operation, { decision: 'refused', by: 'session', reason }));
        return { reply: refuse(reason) };
      }
      const { state } = opened;
      forwarded = restored(request, state);
      admission = state.approved
        ? this.guard.admitContinued(operation, state.reason)
        : this.guard.admitAnswered(operation, state.reason, approvalAnswer(params.inputResponses));
      if (admission.kind === 'forward') this.approvedCalls.set(request.id, state);
    } else {
      admission = this.guard.admit(operation);
    }
    switch (admission.kind) {
      case 'forward':
        return { forward: forwarded };
      case 'refuse':
        return { reply: refuse(admission.reason) };
      case 'ask':
        return this.ask(forwarded, operation, admission, refuse);
    }
  }

  /**
   * Asks a 2026-07-28 client by answering the call with an `input_required` result. The
   * client asks the user and retries the call with the answer and the sealed state, which
   * `admitted` checks. Nothing is held in the meantime.
   */
  private askInBand(
    request: JSONRPCRequest,
    operation: Operation,
    { reason, question, remember }: Question,
    refuse: Reply,
    capabilities: unknown,
  ): Verdict {
    if (!canElicitForm(capabilities)) {
      const why = 'the client cannot ask the user (no elicitation support)';
      this.guard.declined(operation, reason, why);
      return { reply: refuse(`${reason}; ${why}`) };
    }
    const params = request.params ?? {};
    const inner = {
      ...('requestState' in params ? { requestState: params.requestState } : {}),
      ...('inputResponses' in params ? { inputResponses: params.inputResponses } : {}),
    };
    const state: ApprovalState = {
      operation: operation.name,
      args: digestOf(operation.args ?? {}),
      reason,
      ...(Object.keys(inner).length > 0 ? { inner } : {}),
    };
    return {
      reply: resultReply(request.id, {
        resultType: 'input_required',
        inputRequests: { [APPROVAL_KEY]: approvalRequest(question, remember) },
        requestState: this.seal.mint(state),
      }),
    };
  }

  /**
   * Holds the request and asks the user through an elicitation request of mcp-moat's own. The
   * answer comes back as a response from the client, which `fromClient` routes here by id.
   */
  private ask(
    request: JSONRPCRequest,
    operation: Operation,
    asked: Question,
    refuse: Reply,
  ): Verdict | Promise<Verdict> {
    const { reason, question, remember } = asked;
    const modern = modernCapabilities(request.params);
    if (modern !== undefined) {
      return this.askInBand(request, operation, asked, refuse, modern.capabilities);
    }
    if (!this.clientCanAsk) {
      const why = 'the client cannot ask the user (no elicitation support)';
      this.guard.declined(operation, reason, why);
      return { reply: refuse(`${reason}; ${why}`) };
    }
    // A random id: the server shares this id space towards the client, and must not be able
    // to answer for the user by guessing it.
    const questionId = `mcp-moat-${randomUUID()}`;
    return new Promise<Verdict>((resolve) => {
      this.held.set(request.id, () => {
        this.held.delete(request.id);
        this.questions.delete(questionId);
        this.guard.declined(operation, reason, 'the call was cancelled');
        this.io.send(
          'client',
          {
            jsonrpc: '2.0',
            method: 'notifications/cancelled',
            params: {
              requestId: questionId,
              reason: 'the call waiting for this answer was cancelled',
            },
          },
          request.id,
        );
        // A cancelled request gets no response.
        resolve({ drop: true });
      });
      this.questions.set(questionId, (answer) => {
        this.held.delete(request.id);
        const given = 'result' in answer ? answerOf(answer.result) : 'decline';
        if (given !== 'decline') {
          const unrecorded = this.guard.approved(operation, reason, given === 'remember');
          resolve(unrecorded === undefined ? { forward: request } : { reply: refuse(unrecorded) });
          return;
        }
        const why =
          'error' in answer
            ? `the user could not be asked (${answer.error.message})`
            : 'declined by the user';
        this.guard.declined(operation, reason, why);
        resolve({ reply: refuse(`${reason}; ${why}`) });
      });
      // Sent as part of the held call, so over HTTP it arrives on that call's stream.
      this.io.send(
        'client',
        {
          jsonrpc: '2.0',
          id: questionId,
          method: 'elicitation/create',
          params: approvalForm(question, remember),
        },
        request.id,
      );
    });
  }
}

type Question = Extract<Admission, { kind: 'ask' }>;

function contentKindOf(method: string): ContentKind | undefined {
  if (method.startsWith('resources/')) return 'resources';
  if (method.startsWith('prompts/')) return 'prompts';
  return undefined;
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || typeof value === 'number';
}

/**
 * The request as the client first sent it, before mcp-moat's question: mcp-moat's answer and
 * state are taken out, and a server's own are put back.
 */
function restored(request: JSONRPCRequest, state: ApprovalState): JSONRPCRequest {
  const { inputResponses, ...rest } = request.params ?? {};
  const params = Object.fromEntries(Object.entries(rest).filter(([key]) => key !== 'requestState'));
  // The client answers only the latest round, so answers from an earlier server round, held
  // in the state, are merged back in.
  const answers = {
    ...(isRecord(state.inner?.inputResponses) ? state.inner.inputResponses : {}),
    ...Object.fromEntries(
      Object.entries(isRecord(inputResponses) ? inputResponses : {}).filter(
        ([key]) => key !== APPROVAL_KEY,
      ),
    ),
  };
  return {
    ...request,
    params: {
      ...params,
      ...(state.inner?.requestState === undefined
        ? {}
        : { requestState: state.inner.requestState }),
      ...(Object.keys(answers).length > 0 ? { inputResponses: answers } : {}),
    },
  };
}

function resultReply(id: RequestId, result: Record<string, unknown>): JSONRPCMessage {
  return { jsonrpc: '2.0', id, result };
}

function errorReply(id: RequestId, code: number, message: string): JSONRPCMessage {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
