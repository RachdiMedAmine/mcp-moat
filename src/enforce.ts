import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import type { Interceptor, Verdict } from './proxy.js';
import type { ServerPolicy } from './policy.js';

/**
 * Applies a server policy to the message stream: hides denied tools from tools/list results
 * and refuses tools/call requests the policy does not allow, without forwarding them.
 */
export function policyInterceptor(policy: ServerPolicy, log: (line: string) => void): Interceptor {
  // Ids of tools/list requests from the client that are still waiting for the server's answer.
  // Ids are only unique per direction, so these are kept apart from server-initiated requests.
  const pendingListIds = new Set<RequestId>();

  return {
    fromClient(message): Verdict {
      if (!('method' in message) || !('id' in message)) return { forward: message };

      if (message.method === 'tools/list') {
        pendingListIds.add(message.id);
        return { forward: message };
      }

      if (message.method === 'tools/call') {
        const params = message.params ?? {};
        const name = params.name;
        const args = params.arguments ?? {};
        const decision =
          typeof name !== 'string'
            ? { allowed: false as const, reason: 'tools/call without a tool name' }
            : !isRecord(args)
              ? { allowed: false as const, reason: `arguments of "${name}" are not an object` }
              : policy.checkCall(name, args);
        if (decision.allowed) return { forward: message };

        log(`blocked: ${decision.reason}`);
        return {
          // A tool result with isError, rather than a JSON-RPC error, because hosts show the
          // result's text to the model, which can then explain the refusal or try another way.
          reply: {
            jsonrpc: '2.0',
            id: message.id,
            result: {
              content: [{ type: 'text', text: `Blocked by mcp-moat: ${decision.reason}.` }],
              isError: true,
            },
          },
        };
      }

      return { forward: message };
    },

    fromServer(message): Verdict {
      if (!('id' in message) || message.id === undefined || 'method' in message) {
        return { forward: message };
      }
      if (!pendingListIds.delete(message.id) || !('result' in message)) {
        return { forward: message };
      }
      const tools = message.result.tools;
      if (!Array.isArray(tools)) return { forward: message };

      const exposed = tools.filter(
        (tool: unknown) =>
          isRecord(tool) && typeof tool.name === 'string' && policy.exposesTool(tool.name),
      );
      const filtered: JSONRPCMessage = {
        ...message,
        result: { ...message.result, tools: exposed },
      };
      return { forward: filtered };
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
