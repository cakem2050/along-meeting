#!/usr/bin/env node
/**
 * Along Meeting — Standalone Local HTTP + SSE Server (127.0.0.1 loopback only)
 * Wraps MeetingService identically to MCP stdio for the macOS Standalone App (SwiftUI Popover + WKWebView).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeetingService } from './meeting/meeting-service.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_UI_HTML_PATH = path.resolve(__dirname, '..', 'apps', 'meeting-studio', 'dist', 'index.html');
const PLUGIN_MANIFEST_PATH = path.resolve(__dirname, '..', 'plugin.json');
const MAX_BODY_BYTES = 120 * 1024 * 1024; // Allow large audio file base64 imports

function readVersion() {
  try {
    const parsed = JSON.parse(fs.readFileSync(PLUGIN_MANIFEST_PATH, 'utf-8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // ignore
  }
  return '0.0.0';
}

function constantTimeTokenEquals(actual, expected) {
  const a = Buffer.from(String(actual || ''), 'utf-8');
  const b = Buffer.from(String(expected || ''), 'utf-8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readRequestJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body exceeds maximum size'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function createLocalMeetingServer({
  service = null,
  pluginDataDir = null,
  authToken = process.env.ALONG_MEETING_AUTH_TOKEN || '',
  uiHtmlPath = process.env.MEETING_STUDIO_APP_HTML || DEFAULT_UI_HTML_PATH,
  version = readVersion(),
} = {}) {
  const effectiveToken = String(authToken || '').trim() || crypto.randomBytes(24).toString('hex');
  const sseClients = new Set();

  function broadcastEvent(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  const meetingService =
    service ||
    new MeetingService(pluginDataDir, {
      onWhisperDownloadProgress: (status) => {
        broadcastEvent('whisper_download_progress', status);
      },
    });

  const isAuthorized = (req, urlObj) => {
    const headerToken = req.headers['x-along-token'];
    if (constantTimeTokenEquals(headerToken, effectiveToken)) return true;
    const queryToken = urlObj.searchParams.get('token');
    if (constantTimeTokenEquals(queryToken, effectiveToken)) return true;
    return false;
  };

  const requestHandler = async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    // Loopback CORS for local WKWebView / Vite dev
    const origin = req.headers.origin;
    if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Along-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { ok: true, version, pid: process.pid });
      return;
    }

    // Serve UI bundle over standard loopback origin for WKWebView
    if (req.method === 'GET' && (pathname === '/ui' || pathname === '/ui/')) {
      if (!isAuthorized(req, urlObj)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      if (!fs.existsSync(uiHtmlPath)) {
        sendJson(res, 503, { error: `Meeting Studio UI bundle not found at ${uiHtmlPath}` });
        return;
      }
      const html = fs.readFileSync(uiHtmlPath, 'utf-8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (!isAuthorized(req, urlObj)) {
      sendJson(res, 401, { error: 'Unauthorized: invalid or missing X-Along-Token' });
      return;
    }

    // Server-Sent Events stream for real-time Popover <-> Studio sync
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, version })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20_000);
      if (typeof keepAlive.unref === 'function') keepAlive.unref();

      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // Broadcast UI navigation request (e.g. Popover clicked a specific meeting -> focus it in Studio)
    if (req.method === 'POST' && pathname === '/api/focus-meeting') {
      try {
        const body = await readRequestJson(req);
        broadcastEvent('focus_meeting', {
          projectPath: body?.projectPath || null,
          meetingId: body?.meetingId || null,
        });
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { error: err?.message || 'Bad request' });
      }
      return;
    }

    // Standard HostAppLike tool execution endpoint
    if (req.method === 'POST' && pathname.startsWith('/api/tool/')) {
      const toolName = decodeURIComponent(pathname.slice('/api/tool/'.length)).trim();
      if (!toolName) {
        sendJson(res, 400, { isError: true, content: [{ type: 'text', text: 'Missing tool name' }] });
        return;
      }
      try {
        const toolArgs = await readRequestJson(req);
        const result = await meetingService.handleToolCall(toolName, toolArgs);
        sendJson(res, 200, result);
        // Notify other connected clients (Popover <-> Studio) after mutating tool calls
        if (
          toolName !== 'app_meeting_snapshot' &&
          toolName !== 'app_meeting_read_audio' &&
          toolName !== 'app_meeting_browse_dirs' &&
          toolName !== 'app_meeting_build_prompt'
        ) {
          broadcastEvent('state_changed', {
            toolName,
            projectPath: result?.structuredContent?.projectPath || toolArgs?.projectPath || null,
            meetingId:
              result?.structuredContent?.selectedMeeting?.id ||
              result?.structuredContent?.recording?.meetingId ||
              toolArgs?.meetingId ||
              null,
            isRecording: Boolean(result?.structuredContent?.recording?.isRecording),
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sendJson(res, err?.statusCode || 200, {
          isError: true,
          content: [{ type: 'text', text: msg }],
        });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };

  const server = http.createServer(requestHandler);

  async function start(port = 0) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    const boundPort = typeof address === 'object' && address ? address.port : port;
    return {
      port: boundPort,
      host: '127.0.0.1',
      baseUrl: `http://127.0.0.1:${boundPort}`,
      authToken: effectiveToken,
    };
  }

  async function close() {
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    if (meetingService?.recorder?.active) {
      try {
        await meetingService.recorder.stopRecording();
      } catch {
        // ignore
      }
    }
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, requestHandler, meetingService, authToken: effectiveToken, broadcastEvent, start, close };
}

function resolveCliArg(prefix) {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith(prefix)) return arg.slice(prefix.length).trim();
  }
  return '';
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const cliDataDir = resolveCliArg('--data-dir=') || null;
  const cliPortRaw = resolveCliArg('--port=');
  const cliPort = cliPortRaw && Number.isFinite(Number(cliPortRaw)) ? Number(cliPortRaw) : 0;

  const instance = createLocalMeetingServer({ pluginDataDir: cliDataDir });
  instance
    .start(cliPort)
    .then(({ port, host }) => {
      process.stdout.write(
        `ALONG_LOCAL_READY ${JSON.stringify({ port, host, pid: process.pid })}\n`
      );
    })
    .catch((err) => {
      process.stderr.write(`ALONG_LOCAL_ERROR ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });

  const shutdown = () => {
    instance
      .close()
      .catch(() => {})
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
