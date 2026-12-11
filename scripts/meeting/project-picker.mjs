import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IGNORED_VISIBLE_DIRS = new Set(['node_modules', '__pycache__', '.git']);
const DEFAULT_BROWSE_LIMIT = 200;
const NATIVE_PICKER_TIMEOUT_MS = 120_000;

export function isExistingDirectory(dirPath) {
  if (typeof dirPath !== 'string' || dirPath.trim().length === 0 || dirPath.includes('\0')) {
    return false;
  }
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function normalizeUserDirPath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  let expanded = trimmed;
  if (trimmed === '~') {
    expanded = os.homedir();
  } else if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    expanded = path.join(os.homedir(), trimmed.slice(2));
  }

  if (!path.isAbsolute(expanded)) {
    return null;
  }
  return path.resolve(expanded);
}

export function countProjectMeetings(dirPath) {
  if (!isExistingDirectory(dirPath)) return 0;
  const meetingsRoot = path.join(dirPath, 'docs', 'meetings');
  if (!isExistingDirectory(meetingsRoot)) return 0;
  try {
    const entries = fs.readdirSync(meetingsRoot, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(meetingsRoot, entry.name, 'meeting.json');
      if (fs.existsSync(metaPath)) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

function buildBreadcrumbs(absPath) {
  const parsed = path.parse(absPath);
  const root = parsed.root || '/';
  const rel = absPath.slice(root.length);
  const parts = rel.split(path.sep).filter(Boolean);
  const crumbs = [{ label: root === '/' ? '/' : root.replace(/[\\/]+$/, ''), path: root }];
  let acc = root;
  for (const part of parts) {
    acc = path.join(acc, part);
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

export function browseDirectories({ dirPath, currentProjectPath, showHidden = false } = {}) {
  const homeDir = os.homedir();
  const requested = normalizeUserDirPath(dirPath || '');
  const fallback =
    normalizeUserDirPath(currentProjectPath || '') ||
    (isExistingDirectory(homeDir) ? homeDir : process.cwd());
  const targetDir = requested && isExistingDirectory(requested) ? requested : fallback;

  if (!isExistingDirectory(targetDir)) {
    return {
      ok: false,
      currentPath: targetDir,
      parentPath: null,
      breadcrumbs: [],
      shortcuts: [{ id: 'home', label: 'Home', path: homeDir }],
      entries: [],
      truncated: false,
      currentMeetingCount: 0,
      errorMessage: `ไม่พบโฟลเดอร์: ${targetDir}`,
    };
  }

  const parent = path.dirname(targetDir);
  const parentPath = parent && parent !== targetDir ? parent : null;
  const resolvedCurrent = normalizeUserDirPath(currentProjectPath || '');
  const shortcuts = [];
  if (parentPath) shortcuts.push({ id: 'parent', label: 'ขึ้น 1 ชั้น', path: parentPath });
  if (resolvedCurrent && isExistingDirectory(resolvedCurrent) && resolvedCurrent !== targetDir) {
    shortcuts.push({ id: 'current', label: 'โปรเจกต์ปัจจุบัน', path: resolvedCurrent });
  }
  if (isExistingDirectory(homeDir)) {
    shortcuts.push({ id: 'home', label: 'Home', path: homeDir });
  }

  let rawEntries = [];
  try {
    rawEntries = fs.readdirSync(targetDir, { withFileTypes: true });
  } catch (err) {
    return {
      ok: false,
      currentPath: targetDir,
      parentPath,
      breadcrumbs: buildBreadcrumbs(targetDir),
      shortcuts,
      entries: [],
      truncated: false,
      currentMeetingCount: countProjectMeetings(targetDir),
      errorMessage: `ไม่สามารถเปิดดูโฟลเดอร์นี้ได้: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const dirs = [];
  for (const dirent of rawEntries) {
    const name = dirent.name;
    const isHidden = name.startsWith('.');
    if (!showHidden && isHidden) continue;
    if (!showHidden && IGNORED_VISIBLE_DIRS.has(name)) continue;

    const fullPath = path.join(targetDir, name);
    let isDir = dirent.isDirectory();
    if (!isDir && dirent.isSymbolicLink()) {
      isDir = isExistingDirectory(fullPath);
    }
    if (!isDir) continue;

    const meetingCount = countProjectMeetings(fullPath);
    dirs.push({
      name,
      path: fullPath,
      isHidden,
      isCurrentProject: Boolean(resolvedCurrent && resolvedCurrent === fullPath),
      hasMeetings: meetingCount > 0,
      meetingCount,
    });
  }

  dirs.sort((a, b) => {
    if (a.hasMeetings !== b.hasMeetings) return a.hasMeetings ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  const truncated = dirs.length > DEFAULT_BROWSE_LIMIT;
  const entries = truncated ? dirs.slice(0, DEFAULT_BROWSE_LIMIT) : dirs;

  return {
    ok: true,
    currentPath: targetDir,
    parentPath,
    breadcrumbs: buildBreadcrumbs(targetDir),
    shortcuts,
    entries,
    truncated,
    currentMeetingCount: countProjectMeetings(targetDir),
    errorMessage: null,
  };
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
          killed: false,
        });
        return;
      }
      resolve({
        ok: false,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? error.message ?? ''),
        exitCode: typeof error.code === 'number' ? error.code : null,
        errCode: typeof error.code === 'string' ? error.code : null,
        killed: Boolean(error.killed),
      });
    });
  });
}

export async function pickProjectFolderNative(options = {}, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const promptText =
    typeof options.prompt === 'string' && options.prompt.trim().length > 0
      ? options.prompt.trim()
      : 'เลือกโฟลเดอร์โปรเจกต์สำหรับ Along Meeting';

  let startDir = os.homedir();
  if (typeof options.defaultPath === 'string' && options.defaultPath.trim().length > 0) {
    const normalized = normalizeUserDirPath(options.defaultPath);
    if (normalized && isExistingDirectory(normalized)) {
      startDir = normalized;
    }
  }

  if (platform === 'darwin') {
    const appleScript = [
      'on run argv',
      '  set startPath to item 1 of argv',
      '  set promptText to item 2 of argv',
      '  set chosenFolder to choose folder with prompt promptText default location (POSIX file startPath)',
      '  return POSIX path of chosenFolder',
      'end run',
    ].join('\n');

    const res = await execFn('osascript', ['-e', appleScript, '--', startDir, promptText], {
      timeout: NATIVE_PICKER_TIMEOUT_MS,
      encoding: 'utf-8',
    });

    if (res.ok) {
      const picked = res.stdout.trim();
      if (!picked) {
        return { status: 'cancelled', path: null, message: null };
      }
      return { status: 'picked', path: path.resolve(picked), message: null };
    }
    if (res.errCode === 'ENOENT') {
      return {
        status: 'unsupported',
        path: null,
        message: 'ไม่พบคำสั่ง osascript บนระบบ กรุณาใช้ตัวเลือกโฟลเดอร์ในแอปแทน',
      };
    }
    if (res.killed) {
      return {
        status: 'cancelled',
        path: null,
        message: 'หมดเวลาการรอเลือกโฟลเดอร์จากหน้าต่างระบบ',
      };
    }
    if (res.stderr.includes('-128') || /user cancel/i.test(res.stderr)) {
      return { status: 'cancelled', path: null, message: null };
    }
    if (/no user interaction|not allowed|windowserver|connection invalid/i.test(res.stderr)) {
      return {
        status: 'unsupported',
        path: null,
        message: 'สภาพแวดล้อมนี้ไม่สามารถเปิดหน้าต่าง Finder ได้ กรุณาใช้ตัวเลือกโฟลเดอร์ในแอปแทน',
      };
    }
    return {
      status: 'error',
      path: null,
      message: `ไม่สามารถเปิด Finder เพื่อเลือกโฟลเดอร์ได้: ${res.stderr.trim() || 'Unknown error'}`,
    };
  }

  if (platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dlg.Description = $env:AM_PICKER_PROMPT',
      'if ($env:AM_PICKER_START -and (Test-Path -LiteralPath $env:AM_PICKER_START)) { $dlg.SelectedPath = $env:AM_PICKER_START }',
      '$result = $dlg.ShowDialog()',
      'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }',
    ].join('; ');

    const res = await execFn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
      {
        timeout: NATIVE_PICKER_TIMEOUT_MS,
        encoding: 'utf-8',
        windowsHide: true,
        env: {
          ...process.env,
          AM_PICKER_START: startDir,
          AM_PICKER_PROMPT: promptText,
        },
      }
    );

    if (res.errCode === 'ENOENT') {
      return {
        status: 'unsupported',
        path: null,
        message: 'ไม่พบ PowerShell บนระบบ กรุณาใช้ตัวเลือกโฟลเดอร์ในแอปแทน',
      };
    }
    if (res.ok) {
      const picked = res.stdout.trim();
      if (!picked) return { status: 'cancelled', path: null, message: null };
      return { status: 'picked', path: path.resolve(picked), message: null };
    }
    return {
      status: 'error',
      path: null,
      message: `ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ของ Windows ได้: ${res.stderr.trim() || 'Unknown error'}`,
    };
  }

  if (platform === 'linux') {
    const zenityRes = await execFn(
      'zenity',
      ['--file-selection', '--directory', `--title=${promptText}`, `--filename=${startDir}/`],
      { timeout: NATIVE_PICKER_TIMEOUT_MS, encoding: 'utf-8' }
    );
    if (zenityRes.ok && zenityRes.stdout.trim()) {
      return { status: 'picked', path: path.resolve(zenityRes.stdout.trim()), message: null };
    }
    if (!zenityRes.ok && zenityRes.errCode !== 'ENOENT' && zenityRes.exitCode === 1) {
      return { status: 'cancelled', path: null, message: null };
    }

    const kdialogRes = await execFn('kdialog', ['--getexistingdirectory', startDir, '--title', promptText], {
      timeout: NATIVE_PICKER_TIMEOUT_MS,
      encoding: 'utf-8',
    });
    if (kdialogRes.ok && kdialogRes.stdout.trim()) {
      return { status: 'picked', path: path.resolve(kdialogRes.stdout.trim()), message: null };
    }
    if (!kdialogRes.ok && kdialogRes.errCode !== 'ENOENT' && kdialogRes.exitCode === 1) {
      return { status: 'cancelled', path: null, message: null };
    }

    return {
      status: 'unsupported',
      path: null,
      message: 'ไม่พบ zenity หรือ kdialog บนระบบ กรุณาใช้ตัวเลือกโฟลเดอร์ในแอปแทน',
    };
  }

  return {
    status: 'unsupported',
    path: null,
    message: `ระบบปฏิบัติการ "${platform}" ยังไม่รองรับ Native Folder Picker กรุณาใช้ตัวเลือกโฟลเดอร์ในแอปแทน`,
  };
}

function psQuoteSingle(val) {
  return `'${String(val || '').replace(/'/g, "''")}'`;
}

function runWindowsPowerShellStartProcess(execFn, psScript, timeout = 10_000) {
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  return execFn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      timeout,
      encoding: 'utf-8',
      windowsHide: true,
    }
  );
}

export async function revealFolderInOs(projectPath, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const normalized = normalizeUserDirPath(projectPath || '');
  if (!normalized || !isExistingDirectory(normalized)) {
    return { ok: false, openedPath: null, message: 'ไม่พบโฟลเดอร์โปรเจกต์นี้บนดิสก์' };
  }
  const meetingsDir = path.join(normalized, 'docs', 'meetings');
  const targetDir = isExistingDirectory(meetingsDir) ? meetingsDir : normalized;

  if (platform === 'darwin') {
    const res = await execFn('/usr/bin/open', [targetDir], { timeout: 10_000, encoding: 'utf-8' });
    return res.ok
      ? { ok: true, openedPath: targetDir, message: null }
      : { ok: false, openedPath: targetDir, message: res.stderr.trim() || 'ไม่สามารถเปิด Finder ได้' };
  }
  if (platform === 'win32') {
    const psScript = `Start-Process -FilePath 'explorer.exe' -WindowStyle Normal -ArgumentList ${psQuoteSingle(`"${targetDir}"`)} -ErrorAction Stop`;
    const res = await runWindowsPowerShellStartProcess(execFn, psScript);
    return res.ok
      ? { ok: true, openedPath: targetDir, message: null }
      : { ok: false, openedPath: targetDir, message: res.stderr.trim() || 'ไม่สามารถเปิด Explorer ได้' };
  }
  const res = await execFn('xdg-open', [targetDir], { timeout: 10_000, encoding: 'utf-8' });
  return res.ok
    ? { ok: true, openedPath: targetDir, message: null }
    : { ok: false, openedPath: targetDir, message: res.stderr.trim() || 'ไม่สามารถเปิด File Manager ได้' };
}

export async function openFileInOs(filePath, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const normalized = normalizeUserDirPath(filePath || '');
  if (!normalized || !fs.existsSync(normalized)) {
    return { ok: false, openedPath: null, message: 'ไม่พบไฟล์บนดิสก์' };
  }
  if (platform === 'darwin') {
    const res = await execFn('/usr/bin/open', [normalized], { timeout: 10_000, encoding: 'utf-8' });
    return res.ok
      ? { ok: true, openedPath: normalized, message: null }
      : { ok: false, openedPath: normalized, message: res.stderr.trim() || 'ไม่สามารถเปิดไฟล์ได้' };
  }
  if (platform === 'win32') {
    const psScript = `Start-Process -FilePath ${psQuoteSingle(normalized)} -WindowStyle Normal -ErrorAction Stop`;
    const res = await runWindowsPowerShellStartProcess(execFn, psScript);
    return res.ok
      ? { ok: true, openedPath: normalized, message: null }
      : { ok: false, openedPath: normalized, message: res.stderr.trim() || 'ไม่สามารถเปิดไฟล์ได้' };
  }
  const res = await execFn('xdg-open', [normalized], { timeout: 10_000, encoding: 'utf-8' });
  return res.ok
    ? { ok: true, openedPath: normalized, message: null }
    : { ok: false, openedPath: normalized, message: res.stderr.trim() || 'ไม่สามารถเปิดไฟล์ได้' };
}

export async function revealFileInOs(filePath, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const normalized = normalizeUserDirPath(filePath || '');
  if (!normalized || !fs.existsSync(normalized)) {
    return { ok: false, openedPath: null, message: 'ไม่พบไฟล์บนดิสก์' };
  }
  if (platform === 'darwin') {
    const res = await execFn('/usr/bin/open', ['-R', normalized], { timeout: 10_000, encoding: 'utf-8' });
    return res.ok
      ? { ok: true, openedPath: normalized, message: null }
      : { ok: false, openedPath: normalized, message: res.stderr.trim() || 'ไม่สามารถเปิด Finder ได้' };
  }
  if (platform === 'win32') {
    const psScript = `Start-Process -FilePath 'explorer.exe' -WindowStyle Normal -ArgumentList ${psQuoteSingle(`/select,"${normalized}"`)} -ErrorAction Stop`;
    const res = await runWindowsPowerShellStartProcess(execFn, psScript);
    return res.ok
      ? { ok: true, openedPath: normalized, message: null }
      : { ok: false, openedPath: normalized, message: res.stderr.trim() || 'ไม่สามารถเปิด Explorer ได้' };
  }
  const res = await execFn('xdg-open', [path.dirname(normalized)], { timeout: 10_000, encoding: 'utf-8' });
  return res.ok
    ? { ok: true, openedPath: path.dirname(normalized), message: null }
    : { ok: false, openedPath: path.dirname(normalized), message: res.stderr.trim() || 'ไม่สามารถเปิด File Manager ได้' };
}

export async function pickImageFileNative(options = {}, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const execFn = deps.execFileFn ?? runExecFile;
  const promptText =
    typeof options.prompt === 'string' && options.prompt.trim().length > 0
      ? options.prompt.trim()
      : 'เลือกไฟล์โลโก้องค์กร (PNG, JPG, SVG)';

  let startDir = os.homedir();
  if (typeof options.defaultPath === 'string' && options.defaultPath.trim().length > 0) {
    const normalized = normalizeUserDirPath(options.defaultPath);
    if (normalized) {
      const candidate = isExistingDirectory(normalized) ? normalized : path.dirname(normalized);
      if (isExistingDirectory(candidate)) startDir = candidate;
    }
  }

  if (platform === 'darwin') {
    const appleScript = [
      'on run argv',
      '  set startPath to item 1 of argv',
      '  set promptText to item 2 of argv',
      '  set chosenFile to choose file with prompt promptText of type {"public.png", "public.jpeg", "public.svg-image"} default location (POSIX file startPath)',
      '  return POSIX path of chosenFile',
      'end run',
    ].join('\n');

    const res = await execFn('osascript', ['-e', appleScript, '--', startDir, promptText], {
      timeout: NATIVE_PICKER_TIMEOUT_MS,
      encoding: 'utf-8',
    });

    if (res.ok) {
      const picked = res.stdout.trim();
      if (!picked) return { status: 'cancelled', path: null, message: null };
      return { status: 'picked', path: path.resolve(picked), message: null };
    }
    if (res.errCode === 'ENOENT') {
      return { status: 'unsupported', path: null, message: 'ไม่พบคำสั่ง osascript บนระบบ' };
    }
    if (res.killed) {
      return { status: 'cancelled', path: null, message: 'หมดเวลาการรอเลือกไฟล์ภาพ' };
    }
    if (res.stderr.includes('-128') || /user cancel/i.test(res.stderr)) {
      return { status: 'cancelled', path: null, message: null };
    }
    return {
      status: 'error',
      path: null,
      message: `ไม่สามารถเปิดหน้าต่างเลือกไฟล์ภาพได้: ${res.stderr.trim() || 'Unknown error'}`,
    };
  }

  if (platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
      '$dlg.Title = $env:AM_PICKER_PROMPT',
      '$dlg.Filter = "Image Files (*.png;*.jpg;*.jpeg;*.svg)|*.png;*.jpg;*.jpeg;*.svg|All Files (*.*)|*.*"',
      'if ($env:AM_PICKER_START -and (Test-Path -LiteralPath $env:AM_PICKER_START)) { $dlg.InitialDirectory = $env:AM_PICKER_START }',
      '$result = $dlg.ShowDialog()',
      'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.FileName) }',
    ].join('; ');

    const res = await execFn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
      {
        timeout: NATIVE_PICKER_TIMEOUT_MS,
        encoding: 'utf-8',
        windowsHide: true,
        env: {
          ...process.env,
          AM_PICKER_START: startDir,
          AM_PICKER_PROMPT: promptText,
        },
      }
    );

    if (res.errCode === 'ENOENT') {
      return {
        status: 'unsupported',
        path: null,
        message: 'ไม่พบ PowerShell บนระบบ กรุณาระบุ path ของไฟล์ภาพโดยตรง',
      };
    }
    if (res.killed) {
      return { status: 'cancelled', path: null, message: 'หมดเวลาการรอเลือกไฟล์ภาพ' };
    }
    if (res.ok) {
      const picked = res.stdout.trim();
      if (!picked) return { status: 'cancelled', path: null, message: null };
      return { status: 'picked', path: path.resolve(picked), message: null };
    }
    return {
      status: 'error',
      path: null,
      message: `ไม่สามารถเปิดหน้าต่างเลือกไฟล์ภาพของ Windows ได้: ${res.stderr.trim() || 'Unknown error'}`,
    };
  }

  return {
    status: 'unsupported',
    path: null,
    message: `ระบบปฏิบัติการ "${platform}" ยังไม่รองรับตัวเลือกไฟล์ภาพอัตโนมัติ กรุณาระบุ path ของไฟล์โดยตรง`,
  };
}
