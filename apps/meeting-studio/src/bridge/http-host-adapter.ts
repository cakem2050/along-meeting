import type { HostAppLike } from './meeting-bridge';

export interface AlongDesktopConfig {
  baseUrl: string;
  token: string;
  platform?: 'macos' | 'windows' | 'linux';
  theme?: 'dark' | 'light';
}

export interface DesktopSseEvent {
  event: string;
  data: Record<string, unknown>;
}

declare global {
  interface Window {
    __ALONG_DESKTOP__?: AlongDesktopConfig;
    __ALONG_SET_THEME__?: (theme: 'dark' | 'light') => void;
    webkit?: {
      messageHandlers?: {
        alongNative?: {
          postMessage: (payload: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export function getDesktopHostConfig(): AlongDesktopConfig | null {
  if (typeof window === 'undefined') return null;
  const cfg = window.__ALONG_DESKTOP__;
  if (!cfg || typeof cfg.baseUrl !== 'string' || !cfg.baseUrl.trim() || typeof cfg.token !== 'string' || !cfg.token.trim()) {
    return null;
  }
  return {
    baseUrl: cfg.baseUrl.replace(/\/+$/, ''),
    token: cfg.token.trim(),
    platform: cfg.platform || 'macos',
    theme: cfg.theme,
  };
}

export function createHttpHostApp(
  config: AlongDesktopConfig,
  fetchImpl: typeof fetch = fetch
): HostAppLike {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const token = config.token.trim();

  return {
    async callServerTool({ name, arguments: args = {} }) {
      const res = await fetchImpl(`${baseUrl}/api/tool/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Along-Token': token,
        },
        body: JSON.stringify(args),
      });

      if (!res.ok) {
        let errMsg = `Local server returned HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { error?: string; content?: Array<{ text?: string }> };
          errMsg = errJson.error || errJson.content?.[0]?.text || errMsg;
        } catch {
          // keep fallback HTTP error
        }
        return {
          isError: true,
          content: [{ type: 'text', text: errMsg }],
        };
      }

      return (await res.json()) as {
        isError?: boolean;
        structuredContent?: unknown;
        content?: Array<{ type: string; text?: string }>;
      };
    },
    getHostCapabilities() {
      return { message: false };
    },
  };
}

export function subscribeDesktopEvents(
  config: AlongDesktopConfig,
  onEvent: (ev: DesktopSseEvent) => void
): () => void {
  if (typeof EventSource === 'undefined') {
    return () => {};
  }
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/api/events?token=${encodeURIComponent(config.token.trim())}`;
  const es = new EventSource(url);

  const forward = (eventName: string) => (msg: MessageEvent) => {
    try {
      const parsed = JSON.parse(String(msg.data || '{}')) as Record<string, unknown>;
      onEvent({ event: eventName, data: parsed });
    } catch {
      onEvent({ event: eventName, data: {} });
    }
  };

  const eventNames = ['state_changed', 'focus_meeting', 'whisper_download_progress'];
  const listeners = eventNames.map((name) => {
    const fn = forward(name);
    es.addEventListener(name, fn as EventListener);
    return { name, fn };
  });

  return () => {
    for (const { name, fn } of listeners) {
      es.removeEventListener(name, fn as EventListener);
    }
    es.close();
  };
}

export function postNativeDesktopMessage(payload: Record<string, unknown>): boolean {
  if (typeof window === 'undefined') return false;
  const handler = window.webkit?.messageHandlers?.alongNative;
  if (!handler || typeof handler.postMessage !== 'function') return false;
  try {
    handler.postMessage(payload);
    return true;
  } catch {
    return false;
  }
}
