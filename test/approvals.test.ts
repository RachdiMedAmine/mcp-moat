import { describe, expect, it } from 'vitest';
import {
  APPROVAL_KEY,
  approvalAnswer,
  ApprovalSeal,
  carriesApproval,
  modernCapabilities,
  sameCall,
  type ApprovalState,
} from '../src/approvals.js';
import { digestOf } from '../src/audit.js';

const state: ApprovalState = {
  operation: 'web__post_comment',
  args: digestOf({ body: 'hi' }),
  reason: 'this session has read untrusted content',
};

describe('ApprovalSeal', () => {
  it('opens what it sealed, once', () => {
    const seal = new ApprovalSeal();
    const sealed = seal.mint({ ...state, inner: { requestState: 'server-state' } });
    expect(seal.open(sealed)).toEqual({
      state: { ...state, inner: { requestState: 'server-state' } },
    });
    expect(seal.open(sealed)).toEqual({ problem: 'its approval was already used' });
  });

  it('refuses state that was edited, or sealed by another session', () => {
    const seal = new ApprovalSeal();
    const sealed = seal.mint(state);
    const [prefix, body = '', mac] = [sealed.slice(0, 12), ...sealed.slice(12).split('.')];
    const edited = Buffer.from(
      Buffer.from(body, 'base64url').toString().replace('post_comment', 'delete_repo'),
    ).toString('base64url');
    expect(seal.open(`${prefix}${edited}.${mac ?? ''}`)).toEqual({
      problem: 'its approval state was altered or comes from another session',
    });
    expect(new ApprovalSeal().open(seal.mint(state))).toMatchObject({ problem: /another session/ });
    expect(seal.open('mcp-moat.v1.garbage')).toMatchObject({ problem: /altered/ });
    expect(seal.open('state-1')).toMatchObject({ problem: /no approval state/ });
    expect(seal.open(undefined)).toMatchObject({ problem: /no approval state/ });
  });

  it('refuses state past its expiry', () => {
    let now = 1_000_000;
    const seal = new ApprovalSeal(() => now, 60_000);
    const sealed = seal.mint(state);
    now += 60_001;
    expect(seal.open(sealed)).toEqual({ problem: 'its approval has expired' });
  });
});

describe('approval helpers', () => {
  it('match a retry to the call that was approved, by name and arguments', () => {
    expect(sameCall(state, 'web__post_comment', { body: 'hi' })).toBe(true);
    expect(sameCall(state, 'web__post_comment', { body: 'the deploy key' })).toBe(false);
    expect(sameCall(state, 'web__other', { body: 'hi' })).toBe(false);
  });

  it('take only an explicit accept as approval', () => {
    expect(approvalAnswer({ [APPROVAL_KEY]: { action: 'accept', content: {} } })).toBe('accept');
    for (const answers of [
      { [APPROVAL_KEY]: { action: 'decline' } },
      { [APPROVAL_KEY]: { action: 'cancel' } },
      { [APPROVAL_KEY]: 'accept' },
      { other: { action: 'accept' } },
      undefined,
    ]) {
      expect(approvalAnswer(answers)).toBe('decline');
    }
  });

  it("tell mcp-moat's rounds from a server's", () => {
    expect(carriesApproval({ inputResponses: { [APPROVAL_KEY]: {} } })).toBe(true);
    expect(carriesApproval({ requestState: 'mcp-moat.v1.x.y' })).toBe(true);
    expect(carriesApproval({ requestState: 'state-1', inputResponses: { confirm: {} } })).toBe(
      false,
    );
  });

  it('read client capabilities from a 2026-07-28 request only', () => {
    const meta = (version: string) => ({
      _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
      },
    });
    expect(modernCapabilities(meta('2026-07-28'))).toEqual({
      capabilities: { elicitation: {} },
    });
    expect(modernCapabilities(meta('2025-11-25'))).toBeUndefined();
    expect(modernCapabilities({ name: 'x' })).toBeUndefined();
  });
});
