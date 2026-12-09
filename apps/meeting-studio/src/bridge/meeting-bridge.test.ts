import { describe, expect, it, vi } from 'vitest';
import { createMeetingBridge, type HostAppLike } from './meeting-bridge';

function makeHostApp(
  sendMessageImpl: NonNullable<HostAppLike['sendMessage']>
): HostAppLike {
  return {
    callServerTool: vi.fn(),
    sendMessage: vi.fn(sendMessageImpl),
    getHostCapabilities: () => ({ message: {} }),
  };
}

describe('createMeetingBridge.sendChatPrompt', () => {
  it('sends to current conversation without _meta by default', async () => {
    const app = makeHostApp(async () => ({ isError: false }));
    const bridge = createMeetingBridge(app, true);

    const res = await bridge.sendChatPrompt('hello current');
    expect(res).toEqual({ ok: true });
    expect(app.sendMessage).toHaveBeenCalledWith({
      role: 'user',
      content: [{ type: 'text', text: 'hello current' }],
    });
  });

  it('sends to a new background conversation with Antigravity _meta and returns conversationId', async () => {
    const app = makeHostApp(async () => ({
      isError: false,
      _meta: {
        'com.google.antigravity/message': {
          conversationId: 'conv-bg-123',
        },
      },
    }));
    const bridge = createMeetingBridge(app, true);

    const res = await bridge.sendChatPrompt('analyze meeting', { target: 'new' });
    expect(res).toEqual({ ok: true, conversationId: 'conv-bg-123' });
    expect(app.sendMessage).toHaveBeenCalledWith({
      role: 'user',
      content: [{ type: 'text', text: 'analyze meeting' }],
      _meta: {
        'com.google.antigravity/message': { target: 'new' },
      },
    });
  });

  it('returns ok: false with diagnostic error details when host returns isError or throws', async () => {
    const errApp = makeHostApp(async () => ({ isError: true, message: 'conversation busy' }));
    const errBridge = createMeetingBridge(errApp, true);
    const errRes = await errBridge.sendChatPrompt('fail', { target: 'new' });
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain('target=new');
    expect(errRes.error).toContain('conversation busy');

    const throwApp = makeHostApp(async () => {
      throw new Error('disconnected');
    });
    const throwBridge = createMeetingBridge(throwApp, true);
    const throwRes = await throwBridge.sendChatPrompt('boom', { target: 'current' });
    expect(throwRes.ok).toBe(false);
    expect(throwRes.error).toContain('target=current');
    expect(throwRes.error).toContain('disconnected');
  });
});
