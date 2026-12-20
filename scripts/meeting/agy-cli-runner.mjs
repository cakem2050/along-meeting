import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExistingDirectory, normalizeUserDirPath } from './project-picker.mjs';

export const AGY_INSTALL_UNIX_CMD = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
export const AGY_INSTALL_WIN_CMD = 'irm https://antigravity.google/cli/install.ps1 | iex';
export const AGY_SESSION_MCP_ALLOW_RULES = [
  'mcp(along-meeting_meeting/*)',
  'mcp(meeting/*)',
];
const AGY_JOB_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_STDERR_CHARS = 4000;

const AUTH_ERROR_RE =
  /(authentication required|not authenticated|not logged in|login required|please run [`'"]?agy[`'"]?|sign in|unauthenticated|credentials? not found|keyring|unauthorized|\b401\b)/i;

const MCP_PERMISSION_ERROR_RE =
  /(required the ["']?mcp["']? permission|headless mode cannot prompt|auto-denied[\s\S]{0,80}\bmcp\b|\bmcp\b[\s\S]{0,80}auto-denied|\bmcp\b\s+permission\s+(?:was\s+)?denied)/i;

const UNSUPPORTED_SETTINGS_FLAG_RE =
  /(?:flag provided but not defined|unknown flag|unrecognized (?:option|flag))[^\n]*-?-?settings\b/i;

const MEDIA_BUDGET_ERROR_RE =
  /(request inline media budget exceeded|request media exceeds limit|mediaresolve[\s\S]{0,80}budget exceeded)/i;

function expandHome(rawPath) {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) return '';
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function isExecutableFile(filePath, fsImpl = fs) {
  if (!filePath) return false;
  try {
    const stat = fsImpl.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32' && typeof fsImpl.accessSync === 'function') {
      fsImpl.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function runExecFile(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve({
          ok: true,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode: 0,
          errCode: null,
        });
        return;
      }
      resolve({
        ok: false,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? error.message ?? ''),
        exitCode: typeof error.code === 'number' ? error.code : null,
        errCode: typeof error.code === 'string' ? error.code : null,
      });
    });
  });
}

function terminateChildProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return null;
  try {
    proc.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
  } catch {
    // ignore already-exited process
  }
  const killTimer = setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill(process.platform === 'win32' ? undefined : 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }, 1500);
  if (typeof killTimer.unref === 'function') {
    killTimer.unref();
  }
  return killTimer;
}

export function buildAgySpawnEnv(baseEnv = process.env, platform = process.platform) {
  const env = { ...baseEnv };
  if (platform !== 'win32') {
    const home = os.homedir();
    const extraDirs = [
      path.join(home, '.local', 'bin'),
      path.join(home, '.antigravity', 'bin'),
      path.join(home, '.gemini', 'antigravity', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ];
    const currentParts = String(env.PATH || '')
      .split(':')
      .filter(Boolean);
    const merged = [...new Set([...extraDirs, ...currentParts])];
    env.PATH = merged.join(':');
  }
  return env;
}

export function detectAgyCli(
  customPath = '',
  { env = process.env, platform = process.platform, fsImpl = fs, spawnSyncFn = spawnSync } = {}
) {
  const home = os.homedir();
  const candidates = [
    expandHome(customPath),
    expandHome(env?.AGY_CLI_PATH || ''),
    ...(platform === 'win32'
      ? [
          path.join(home, '.local', 'bin', 'agy.exe'),
          path.join(home, '.gemini', 'antigravity', 'bin', 'agy.exe'),
          path.join(home, 'AppData', 'Local', 'Programs', 'antigravity', 'agy.exe'),
          path.join(home, 'AppData', 'Local', 'Programs', 'antigravity', 'bin', 'agy.exe'),
          path.join(home, '.antigravity', 'bin', 'agy.exe'),
        ]
      : [
          path.join(home, '.local', 'bin', 'agy'),
          path.join(home, '.antigravity', 'bin', 'agy'),
          path.join(home, '.gemini', 'antigravity', 'bin', 'agy'),
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
          '/Applications/Antigravity.app/Contents/Resources/app/bin/agy',
        ]),
    ...(platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy']),
  ];

  const lookupEnv = buildAgySpawnEnv(env, platform);

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (path.isAbsolute(candidate)) {
      if (isExecutableFile(candidate, fsImpl)) return candidate;
      continue;
    }
    const cmd = platform === 'win32' ? 'where' : 'which';
    try {
      const res = spawnSyncFn(cmd, [candidate], {
        encoding: 'utf-8',
        timeout: 3000,
        env: lookupEnv,
        windowsHide: true,
      });
      if (res && res.status === 0 && res.stdout) {
        const first = String(res.stdout).trim().split(/\r?\n/)[0]?.trim();
        if (first && isExecutableFile(first, fsImpl)) return first;
      }
    } catch {
      // ignore lookup error
    }
  }

  return null;
}

export function isAuthRequiredError(text) {
  return AUTH_ERROR_RE.test(String(text || ''));
}

export function isMcpPermissionError(text) {
  return MCP_PERMISSION_ERROR_RE.test(String(text || ''));
}

export function isUnsupportedSettingsFlagError(text) {
  return UNSUPPORTED_SETTINGS_FLAG_RE.test(String(text || ''));
}

export function isMediaBudgetError(text) {
  return MEDIA_BUDGET_ERROR_RE.test(String(text || ''));
}

/**
 * Least-privilege session-only settings passed via `agy --settings` (never persisted)
 * so headless `agy -p` can call Along Meeting's own MCP tools without interactive prompts
 * or `--dangerously-skip-permissions`.
 */
export function buildAgySessionSettings() {
  return {
    permissions: {
      allow: [...AGY_SESSION_MCP_ALLOW_RULES],
    },
  };
}

function describeToolStep(toolName, argsObj) {
  const cleanName = String(toolName || '').toLowerCase();
  const argsStr = typeof argsObj === 'string' ? argsObj : JSON.stringify(argsObj || {});

  if (cleanName.includes('meeting_save_transcript')) {
    return { message: 'กำลังบันทึกบทสนทนา (transcript.md)...', detail: toolName };
  }
  if (cleanName.includes('meeting_save_summary')) {
    return { message: 'กำลังบันทึกสรุปประชุมและสร้างรายงาน PDF...', detail: toolName };
  }
  if (cleanName.includes('meeting_export_pdf')) {
    return { message: 'กำลังสร้างรายงาน PDF...', detail: toolName };
  }
  if (cleanName.includes('meeting_get') || cleanName.includes('meeting_list')) {
    return { message: 'กำลังโหลดข้อมูลการประชุม...', detail: toolName };
  }
  if (cleanName.includes('read_file') || cleanName.includes('view_file')) {
    const chunkMatch = argsStr.match(/chunk-(\d+)/i);
    if (chunkMatch) {
      const partMatch = argsStr.match(/chunk-\d+-part-(\d+)/i);
      const fileMatch = argsStr.match(/(chunk-\d+[^"'\\\s]*)/i);
      return {
        message: partMatch
          ? `กำลังฟังไฟล์เสียง Chunk #${Number(chunkMatch[1])} (ส่วนที่ ${Number(partMatch[1])})...`
          : `กำลังฟังไฟล์เสียง Chunk #${Number(chunkMatch[1])}...`,
        detail: fileMatch ? fileMatch[1] : null,
      };
    }
    if (/\.(m4a|wav|mp3|ogg|webm|flac|aac|caf)/i.test(argsStr)) {
      return { message: 'กำลังฟังไฟล์เสียงประชุม...', detail: null };
    }
    if (/transcript\.md/i.test(argsStr)) {
      return { message: 'กำลังอ่านบทสนทนา (transcript.md)...', detail: 'transcript.md' };
    }
    if (/SKILL\.md/i.test(argsStr)) {
      return { message: 'กำลังโหลดแนวทางสรุปประชุม (meeting-notes)...', detail: 'SKILL.md' };
    }
    return { message: 'กำลังอ่านไฟล์ประกอบการประชุม...', detail: null };
  }
  if (cleanName) {
    return { message: `กำลังเรียกเครื่องมือ ${toolName}...`, detail: null };
  }
  return null;
}

export function parseAgyStreamLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;

  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;

  const eventType = String(obj.type || obj.event || '').toLowerCase();

  if (eventType === 'init' || eventType === 'session_start' || eventType === 'start') {
    return {
      kind: 'init',
      message: 'กำลังเชื่อมต่อ Antigravity CLI (agy)...',
    };
  }

  if (eventType === 'error' || obj.isError === true || obj.is_error === true) {
    const errText =
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.error?.message === 'string' && obj.error.message) ||
      (typeof obj.message === 'string' && obj.message) ||
      (typeof obj.result === 'string' && obj.result) ||
      '';
    return {
      kind: 'error',
      error: errText.trim(),
    };
  }

  if (eventType === 'result' || eventType === 'done' || eventType === 'final') {
    const isErr = Boolean(obj.is_error || obj.isError || obj.status === 'error' || obj.error);
    const errText =
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.error?.message === 'string' && obj.error.message) ||
      (isErr && typeof obj.message === 'string' ? obj.message : '') ||
      '';
    const text =
      (typeof obj.result === 'string' && obj.result) ||
      (typeof obj.text === 'string' && obj.text) ||
      (typeof obj.response === 'string' && obj.response) ||
      '';
    return {
      kind: 'result',
      isError: isErr,
      error: errText.trim(),
      text: text.trim(),
    };
  }

  // Extract tool call info from various NDJSON step_update / tool_use shapes
  const toolName =
    obj.toolName ||
    obj.tool_name ||
    obj.toolCall?.name ||
    obj.tool_call?.name ||
    obj.step?.toolCall?.name ||
    obj.step?.toolName ||
    obj.step?.name ||
    obj.name ||
    '';
  const toolArgs =
    obj.args ||
    obj.arguments ||
    obj.input ||
    obj.toolCall?.args ||
    obj.toolCall?.arguments ||
    obj.tool_call?.args ||
    obj.step?.toolCall?.args ||
    obj.step?.args ||
    null;

  if (toolName) {
    const stepInfo = describeToolStep(toolName, toolArgs);
    if (stepInfo?.message) {
      return {
        kind: 'progress',
        toolName: String(toolName),
        message: stepInfo.message,
        detail: stepInfo.detail || null,
      };
    }
  }

  if (eventType === 'step_update' || eventType === 'thinking' || eventType === 'assistant') {
    const rawSnippet =
      (typeof obj.message === 'string' && obj.message) ||
      (typeof obj.text === 'string' && obj.text) ||
      (typeof obj.content === 'string' && obj.content) ||
      '';
    const cleanSnippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 140);
    return {
      kind: 'progress',
      message: 'Antigravity CLI กำลังวิเคราะห์และเรียบเรียงข้อมูล...',
      detail: cleanSnippet || null,
    };
  }

  return null;
}

const CONVERSATION_TIER_ALIASES = new Set(['auto', 'default', 'pro', 'flash', 'flash_lite']);

export function resolveAgyCliModelArg(model) {
  const trimmed = String(model || '').trim();
  if (!trimmed) return null;
  if (CONVERSATION_TIER_ALIASES.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function shellQuoteSingle(val) {
  return `'${String(val || '').replace(/'/g, `'\\''`)}'`;
}

function psQuoteSingle(val) {
  return `'${String(val || '').replace(/'/g, "''")}'`;
}

export function buildAgySetupCommand({ binaryPath = null, mode = 'auto', platform = process.platform } = {}) {
  const effectiveMode =
    mode === 'login' || (mode === 'auto' && Boolean(binaryPath)) ? 'login' : 'install_and_login';

  if (platform === 'win32') {
    if (effectiveMode === 'login') {
      const bin = binaryPath ? `& ${psQuoteSingle(binaryPath)}` : 'agy';
      return {
        mode: 'login',
        command: `Write-Host '=== Along Meeting: Login Antigravity CLI (agy) ==='; ${bin} login`,
      };
    }
    return {
      mode: 'install_and_login',
      command: [
        `Write-Host '=== Along Meeting: Install & Login Antigravity CLI (agy) ==='`,
        AGY_INSTALL_WIN_CMD,
        `$env:Path = (@([Environment]::GetEnvironmentVariable('Path','User'), [Environment]::GetEnvironmentVariable('Path','Machine'), $env:Path) | Where-Object { $_ }) -join ';'`,
        'agy login',
      ].join('; '),
    };
  }

  if (effectiveMode === 'login') {
    const binCmd = binaryPath ? shellQuoteSingle(binaryPath) : 'agy';
    return {
      mode: 'login',
      command: [
        'echo "=== Along Meeting: ล็อกอิน Antigravity CLI (agy) ==="',
        'echo "กรุณาล็อกอินในเบราว์เซอร์ที่เปิดขึ้น เมื่อเสร็จแล้วกลับไปใช้งานใน Along Meeting ได้ทันที"',
        `${binCmd} login`,
      ].join(' && '),
    };
  }

  return {
    mode: 'install_and_login',
    command: [
      'echo "=== Along Meeting: ติดตั้งและล็อกอิน Antigravity CLI (agy) ==="',
      AGY_INSTALL_UNIX_CMD,
      'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
      'echo ""',
      'echo "ติดตั้ง agy เสร็จแล้ว กำลังเปิดหน้าล็อกอิน (เมื่อล็อกอินเสร็จ กลับไปใช้งานใน Along Meeting ได้ทันที)..."',
      'agy login',
    ].join(' && '),
  };
}

export async function launchAgySetupTerminal(
  { binaryPath = null, mode = 'auto' } = {},
  deps = {}
) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const { mode: resolvedMode, command } = buildAgySetupCommand({ binaryPath, mode, platform });

  if (platform === 'darwin') {
    const appleScript = [
      'on run argv',
      '  set cmdText to item 1 of argv',
      '  tell application "Terminal"',
      '    activate',
      '    do script cmdText',
      '  end tell',
      'end run',
    ].join('\n');

    const res = await execFn('osascript', ['-e', appleScript, '--', command], {
      timeout: 15_000,
      encoding: 'utf-8',
    });

    if (res.ok) {
      return {
        ok: true,
        launched: true,
        mode: resolvedMode,
        command,
        message:
          resolvedMode === 'login'
            ? 'เปิด Terminal เพื่อล็อกอิน agy CLI แล้ว — ล็อกอินเสร็จกลับมากดใช้งานได้ทันที'
            : 'เปิด Terminal เพื่อติดตั้งและล็อกอิน agy CLI แล้ว — ทำตามขั้นตอนในหน้าต่าง Terminal ให้เสร็จแล้วกลับมากดใช้งานได้ทันที',
      };
    }

    return {
      ok: false,
      launched: false,
      mode: resolvedMode,
      command,
      message: `ไม่สามารถเปิด Terminal อัตโนมัติได้ (${res.stderr.trim() || 'osascript error'}) — กรุณาคัดลอกคำสั่งไปรันใน Terminal เอง`,
    };
  }

  if (platform === 'win32') {
    const encodedCommand = Buffer.from(command, 'utf16le').toString('base64');
    const res = await execFn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Start-Process -FilePath 'powershell.exe' -WindowStyle Normal -ArgumentList '-NoExit','-EncodedCommand','${encodedCommand}'`,
      ],
      { timeout: 15_000, encoding: 'utf-8', windowsHide: true }
    );
    if (res.ok) {
      return {
        ok: true,
        launched: true,
        mode: resolvedMode,
        command,
        message:
          resolvedMode === 'login'
            ? 'เปิด PowerShell เพื่อล็อกอิน agy CLI แล้ว'
            : 'เปิด PowerShell เพื่อติดตั้งและล็อกอิน agy CLI แล้ว',
      };
    }
    const errDetail = res.stderr.trim();
    return {
      ok: false,
      launched: false,
      mode: resolvedMode,
      command,
      message: errDetail
        ? `ไม่สามารถเปิด PowerShell อัตโนมัติได้ (${errDetail}) — กรุณาคัดลอกคำสั่งไปรันเอง`
        : 'ไม่สามารถเปิด PowerShell อัตโนมัติได้ — กรุณาคัดลอกคำสั่งไปรันเอง',
    };
  }

  return {
    ok: false,
    launched: false,
    mode: resolvedMode,
    command,
    message: 'กรุณาเปิด Terminal แล้วรันคำสั่งด้านล่างเพื่อติดตั้งและล็อกอิน agy CLI',
  };
}

export class AgyCliRunner {
  constructor(options = {}) {
    this.spawnFn = options.spawnFn || spawn;
    this.env = options.env || process.env;
    this.platform = options.platform || process.platform;
    this.timeoutMs = options.timeoutMs || AGY_JOB_TIMEOUT_MS;
    this.activeControls = new Map();
  }

  hasActiveJob(meetingId) {
    return this.activeControls.has(meetingId);
  }

  cancelJob(meetingId) {
    const control = this.activeControls.get(meetingId);
    if (!control) {
      return { cancelled: false, killedProcess: false };
    }
    control.cancelled = true;
    this.activeControls.delete(meetingId);
    if (control.timeoutTimer) {
      clearTimeout(control.timeoutTimer);
      control.timeoutTimer = null;
    }
    if (control.tempSettingsFile) {
      const tmpFile = control.tempSettingsFile;
      control.tempSettingsFile = null;
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore temp cleanup failure
      }
    }
    const hadProc = Boolean(
      control.proc && control.proc.exitCode === null && control.proc.signalCode === null
    );
    terminateChildProcess(control.proc);
    return { cancelled: true, killedProcess: hadProc };
  }

  startJob({
    meetingId,
    projectPath,
    prompt,
    model = 'pro',
    binaryPath,
    onProgress,
    onLog,
    onExit,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Prompt is required to run agy CLI');
    }
    if (!binaryPath) {
      throw new Error('ไม่พบ Antigravity CLI (agy) ในเครื่อง');
    }

    // Cancel any stale job for the same meetingId before starting a new one
    if (this.activeControls.has(meetingId)) {
      this.cancelJob(meetingId);
    }

    const modelArg = resolveAgyCliModelArg(model);
    const resolvedProject = normalizeUserDirPath(projectPath || '');
    const cwd = resolvedProject && isExistingDirectory(resolvedProject) ? resolvedProject : os.homedir();
    const useShell = this.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath);
    const sessionSettingsJson = JSON.stringify(buildAgySessionSettings());

    const control = {
      meetingId,
      proc: null,
      cancelled: false,
      timedOut: false,
      timeoutTimer: null,
      tempSettingsFile: null,
    };
    this.activeControls.set(meetingId, control);

    const cleanupTempSettings = () => {
      if (!control.tempSettingsFile) return;
      const tmpFile = control.tempSettingsFile;
      control.tempSettingsFile = null;
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore temp cleanup failure
      }
    };

    const emitLog = (level, message, detail = null) => {
      if (typeof onLog !== 'function') return;
      const cleanMsg = String(message || '').trim();
      if (!cleanMsg) return;
      const cleanDetail = detail ? String(detail).replace(/\s+/g, ' ').trim().slice(0, 220) : null;
      onLog({
        ts: new Date().toISOString(),
        level,
        message: cleanMsg,
        ...(cleanDetail ? { detail: cleanDetail } : {}),
      });
    };

    emitLog(
      'info',
      'เริ่มรัน Antigravity CLI (agy)...',
      modelArg ? `model: ${modelArg}` : 'model: ค่าเริ่มต้นของ agy'
    );

    let settled = false;
    const finalize = (payload) => {
      if (settled) return;
      settled = true;
      cleanupTempSettings();
      if (control.timeoutTimer) {
        clearTimeout(control.timeoutTimer);
        control.timeoutTimer = null;
      }
      if (this.activeControls.get(meetingId) === control) {
        this.activeControls.delete(meetingId);
      }
      if (typeof onExit === 'function') {
        onExit({
          ...payload,
          cancelled: control.cancelled,
          timedOut: control.timedOut,
        });
      }
    };

    control.timeoutTimer = setTimeout(() => {
      if (settled) return;
      control.timedOut = true;
      emitLog('error', 'หมดเวลาการทำงาน (Timeout 10 นาที) — กำลังหยุดโปรเซส agy');
      terminateChildProcess(control.proc);
    }, this.timeoutMs);
    if (typeof control.timeoutTimer.unref === 'function') {
      control.timeoutTimer.unref();
    }

    const buildSpawnArgs = (includeSettings) => {
      const baseArgs = [
        '-p',
        cleanPrompt,
        '--mode',
        'auto',
        '--output-format',
        'stream-json',
        ...(modelArg ? ['--model', modelArg] : []),
      ];
      if (!includeSettings) return baseArgs;

      let settingsValue = sessionSettingsJson;
      if (useShell) {
        // Avoid cmd.exe quote mangling for .cmd/.bat wrappers by passing a temp JSON file path
        const tmpFile = path.join(
          os.tmpdir(),
          `along-meeting-agy-settings-${process.pid}-${crypto.randomBytes(6).toString('hex')}.json`
        );
        try {
          fs.writeFileSync(tmpFile, `${sessionSettingsJson}\n`, 'utf-8');
          control.tempSettingsFile = tmpFile;
          settingsValue = tmpFile;
        } catch {
          // fall back to inline JSON if temp write fails
        }
      }
      return [...baseArgs, '--settings', settingsValue];
    };

    const launchAttempt = (includeSettings) => {
      const args = buildSpawnArgs(includeSettings);
      const proc = this.spawnFn(binaryPath, args, {
        cwd,
        env: buildAgySpawnEnv(this.env, this.platform),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        ...(useShell ? { shell: true } : {}),
      });
      control.proc = proc;

      let stdoutBuffer = '';
      let stderrBuffer = '';
      let stderrText = '';
      let lastErrorFromStream = '';
      let lastResultText = '';

      const handleLine = (rawLine) => {
        const ev = parseAgyStreamLine(rawLine);
        if (!ev) return;
        if (ev.kind === 'error' && ev.error) {
          lastErrorFromStream = ev.error;
          emitLog('error', ev.error);
          return;
        }
        if (ev.kind === 'result') {
          if (ev.text) lastResultText = ev.text;
          if (ev.isError && ev.error) {
            lastErrorFromStream = ev.error;
            emitLog('error', ev.error);
          } else {
            emitLog('info', 'Antigravity CLI ประมวลผลเสร็จสิ้น', ev.text ? ev.text.slice(0, 140) : null);
          }
          return;
        }
        if (ev.kind === 'init' && ev.message) {
          emitLog('info', 'เชื่อมต่อ Antigravity CLI (agy) สำเร็จ');
          if (typeof onProgress === 'function') onProgress(ev.message, ev);
          return;
        }
        if (ev.kind === 'progress' && ev.message) {
          emitLog('step', ev.message, ev.detail || null);
          if (typeof onProgress === 'function') onProgress(ev.message, ev);
        }
      };

      const handleStderrLine = (rawLine) => {
        const clean = String(rawLine || '').trim();
        if (!clean) return;
        const isErr = /error|failed|invalid|denied|unauthenticated|authentication required/i.test(clean);
        emitLog(isErr ? 'error' : 'warn', clean.slice(0, 240));
      };

      if (proc.stdout) {
        proc.stdout.on('data', (chunk) => {
          stdoutBuffer += chunk.toString('utf-8');
          let idx = stdoutBuffer.indexOf('\n');
          while (idx !== -1) {
            const line = stdoutBuffer.slice(0, idx);
            stdoutBuffer = stdoutBuffer.slice(idx + 1);
            handleLine(line);
            idx = stdoutBuffer.indexOf('\n');
          }
        });
      }

      if (proc.stderr) {
        proc.stderr.on('data', (chunk) => {
          const text = chunk.toString('utf-8');
          stderrText += text;
          if (stderrText.length > MAX_STDERR_CHARS) {
            stderrText = stderrText.slice(-MAX_STDERR_CHARS);
          }
          stderrBuffer += text;
          let idx = stderrBuffer.indexOf('\n');
          while (idx !== -1) {
            const line = stderrBuffer.slice(0, idx);
            stderrBuffer = stderrBuffer.slice(idx + 1);
            handleStderrLine(line);
            idx = stderrBuffer.indexOf('\n');
          }
        });
      }

      proc.on('error', (err) => {
        if (control.proc !== proc) return;
        const msg = err instanceof Error ? err.message : String(err);
        emitLog('error', `ไม่สามารถเริ่มโปรเซส agy ได้: ${msg}`);
        finalize({
          exitCode: null,
          signal: null,
          error: msg,
          stderr: stderrText.trim(),
          needsAuth: isAuthRequiredError(msg),
          needsMcpPermission: isMcpPermissionError(msg),
          mediaBudgetExceeded: isMediaBudgetError(msg),
        });
      });

      proc.on('close', (code, signal) => {
        if (control.proc !== proc) return;
        if (stdoutBuffer.trim()) {
          handleLine(stdoutBuffer);
          stdoutBuffer = '';
        }
        if (stderrBuffer.trim()) {
          handleStderrLine(stderrBuffer);
          stderrBuffer = '';
        }
        const combinedError = [lastErrorFromStream, stderrText.trim()].filter(Boolean).join(' — ');
        const combinedDiagnostic = [combinedError, lastResultText].filter(Boolean).join(' — ');

        // Backward compatibility: older agy versions that do not support --settings retry once without it
        if (
          includeSettings &&
          !control.cancelled &&
          !control.timedOut &&
          code !== 0 &&
          isUnsupportedSettingsFlagError(combinedError)
        ) {
          cleanupTempSettings();
          emitLog('warn', 'agy CLI รุ่นนี้ยังไม่รองรับ --settings — กำลังลองรันใหม่โดยไม่ส่ง --settings');
          launchAttempt(false);
          return;
        }

        const needsAuth = isAuthRequiredError(combinedDiagnostic);
        const needsMcpPermission = isMcpPermissionError(combinedDiagnostic);
        const mediaBudgetExceeded = isMediaBudgetError(combinedDiagnostic);
        finalize({
          exitCode: typeof code === 'number' ? code : null,
          signal: signal || null,
          error: combinedError,
          stderr: stderrText.trim(),
          needsAuth,
          needsMcpPermission,
          mediaBudgetExceeded,
        });
      });

      return proc;
    };

    const initialProc = launchAttempt(true);

    return {
      pid: initialProc.pid ?? null,
      model: modelArg || 'default',
      cwd,
    };
  }
}
