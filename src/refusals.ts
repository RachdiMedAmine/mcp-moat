/**
 * JSON-RPC error code for a resource read or prompt that mcp-moat refused. Tool calls are
 * refused with an `isError` result instead (see `blockedToolResult`). The code sits in the
 * range JSON-RPC reserves for implementations and is not used by the MCP SDK.
 */
export const BLOCKED_ERROR_CODE = -32003;

export const blockedText = (reason: string): string => `Blocked by mcp-moat: ${reason}.`;

/**
 * A tool result rather than a JSON-RPC error, because hosts show the result's text to the
 * model, which can then explain the refusal or try another way.
 */
export const blockedToolResult = (reason: string) => ({
  content: [{ type: 'text' as const, text: blockedText(reason) }],
  isError: true,
});

/**
 * Whether client capabilities allow a form elicitation. Clients from before URL mode existed
 * declare `elicitation: {}`, which means form.
 */
export function canElicitForm(capabilities: unknown): boolean {
  if (!isRecord(capabilities) || !isRecord(capabilities.elicitation)) return false;
  const { form, url } = capabilities.elicitation;
  return form !== undefined || url === undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
