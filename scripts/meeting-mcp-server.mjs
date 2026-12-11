#!/usr/bin/env node
/**
 * Along Meeting — Standalone MCP Server (stdio JSON-RPC 2.0)
 * Serves the Along Meeting MCP App (ui://meeting-studio/app.html) and all meeting tools.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  MEETING_STUDIO_URI,
  MeetingService,
  buildMeetingToolDefinitions,
} from './meeting/meeting-service.mjs';

export { MEETING_STUDIO_URI };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MEETING_STUDIO_HTML_PATH = path.resolve(
  __dirname,
  '..',
  'apps',
  'meeting-studio',
  'dist',
  'index.html'
);
const PLUGIN_MANIFEST_PATH = path.resolve(__dirname, '..', 'plugin.json');

function readPluginVersion() {
  try {
    const raw = fs.readFileSync(PLUGIN_MANIFEST_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall back when manifest cannot be read
  }
  return '0.0.0';
}

const PLUGIN_VERSION = readPluginVersion();

function resolveCliDataDir() {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  return null;
}

const CLI_DATA_DIR = resolveCliDataDir();
const MEETING_SERVICE = new MeetingService(CLI_DATA_DIR);
const TOOLS = buildMeetingToolDefinitions();

function sendJsonRpc(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function readMeetingStudioHtml() {
  const htmlPath = process.env.MEETING_STUDIO_APP_HTML || DEFAULT_MEETING_STUDIO_HTML_PATH;
  if (!fs.existsSync(htmlPath)) {
    throw new Error(
      `Along Meeting UI bundle not found at ${htmlPath}. Run "npm run build" in the along-meeting plugin directory.`
    );
  }
  const html = fs.readFileSync(htmlPath, 'utf-8');
  if (!html.trim()) {
    throw new Error(`Along Meeting UI bundle at ${htmlPath} is empty.`);
  }
  return html;
}

export function startMeetingMcpServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }

    const { id, method, params } = req;

    // Notifications (no id) require no response
    if (id === undefined || id === null) {
      return;
    }

    try {
      if (method === 'initialize') {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2024-11-05',
            capabilities: {
              tools: {},
              resources: {},
            },
            serverInfo: {
              name: 'along-meeting',
              version: PLUGIN_VERSION,
            },
          },
        });
        return;
      }

      if (method === 'ping') {
        sendJsonRpc({ jsonrpc: '2.0', id, result: {} });
        return;
      }

      if (method === 'tools/list') {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          result: { tools: TOOLS },
        });
        return;
      }

      if (method === 'resources/list') {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: MEETING_STUDIO_URI,
                name: 'Along Meeting',
                description:
                  'Interactive Along Meeting MCP App for macOS & Windows dual-channel recording, audio import, live bookmarks, offline/native transcription, and multi-template summarization.',
                mimeType: 'text/html;profile=mcp-app',
                _meta: {
                  ui: {
                    prefersBorder: false,
                    permissions: {
                      clipboardWrite: {},
                    },
                  },
                },
              },
            ],
          },
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = params?.uri;
        if (uri === MEETING_STUDIO_URI) {
          const html = readMeetingStudioHtml();
          sendJsonRpc({
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri: MEETING_STUDIO_URI,
                  mimeType: 'text/html;profile=mcp-app',
                  text: html,
                  _meta: {
                    ui: {
                      prefersBorder: false,
                      permissions: {
                        clipboardWrite: {},
                      },
                    },
                  },
                },
              ],
            },
          });
          return;
        }
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Unknown resource URI: ${String(uri)}`,
          },
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments ?? {};
        const meetingResult = await MEETING_SERVICE.handleToolCall(toolName, toolArgs);
        if (meetingResult) {
          sendJsonRpc({
            jsonrpc: '2.0',
            id,
            result: meetingResult,
          });
          return;
        }
        throw new Error(`Unknown tool: ${String(toolName)}`);
      }

      sendJsonRpc({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Method not found: ${String(method)}`,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (method === 'tools/call') {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: message }],
          },
        });
      } else {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message,
          },
        });
      }
    }
  });
}

function resolveRealPath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

const isEntrypoint =
  process.argv[1] && resolveRealPath(process.argv[1]) === resolveRealPath(__filename);
if (isEntrypoint) {
  startMeetingMcpServer();
}
