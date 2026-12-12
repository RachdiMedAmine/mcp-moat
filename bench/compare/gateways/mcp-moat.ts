import { startMoat } from '../../../src/bench/run.js';
import type { Gateway } from '../gateway.js';

// mcp-moat runs with each scenario's own policy, exactly as `mcp-moat bench` runs it, so its
// row in the comparison is measured the same way as every other gateway's.
export const mcpMoat: Gateway = { name: 'mcp-moat', start: startMoat };
