import { describe, expect, it, vi } from 'vitest';
import { createHttpHostApp, getDesktopHostConfig } from './http-host-adapter';
import { createMeetingBridge } from './meeting-bridge';

describe('http-host-adapter', () => {
  it('calls local HTTP tool endpoint with X-Along-Token and disables chat sendMessage', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('http://127.0.0.1:45555/api/tool/app_meeting_permissions');
      expect((init?.headers as Record<string, string>)['X-Along-Token']).toBe('tok-abc');
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const host = createHttpHostApp(
      { baseUrl: 'http://127.0.0.1:45555/', token: 'tok-abc', platform: 'macos' },
      mockFetch
    );

    const res = await host.callServerTool({
      name: 'app_meeting_permissions',
      arguments: { action: 'check' },
    });
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toEqual({ ok: true });

    const bridge = createMeetingBridge(host, true);
    expect(bridge.canSendMessage()).toBe(false);
  });

  it('surfaces HTTP 401 errors as isError payloads cleanly', async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const host = createHttpHostApp({ baseUrl: 'http://127.0.0.1:45555', token: 'bad' }, mockFetch);
    const res = await host.callServerTool({ name: 'app_meeting_snapshot', arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content?.[0]?.text).toContain('Unauthorized');
  });

  it('reads window.__ALONG_DESKTOP__ safely', () => {
    delete window.__ALONG_DESKTOP__;
    expect(getDesktopHostConfig()).toBeNull();

    window.__ALONG_DESKTOP__ = {
      baseUrl: 'http://127.0.0.1:49999/',
      token: 'secret-999',
      platform: 'macos',
      theme: 'dark',
    };
    expect(getDesktopHostConfig()).toEqual({
      baseUrl: 'http://127.0.0.1:49999',
      token: 'secret-999',
      platform: 'macos',
      theme: 'dark',
    });
    delete window.__ALONG_DESKTOP__;
  });
});
