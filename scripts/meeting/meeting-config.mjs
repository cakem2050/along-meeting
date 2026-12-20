import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectAgyCli } from './agy-cli-runner.mjs';
import { countProjectMeetings, isExistingDirectory, normalizeUserDirPath } from './project-picker.mjs';

export const MAX_RECENT_PROJECTS = 10;
export const CONFIG_SCHEMA_VERSION = 2;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const WHISPER_MODEL_FILENAME = 'ggml-large-v3-turbo-q5_0.bin';
export const WHISPER_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin';

export const MEETING_TEMPLATES = [
  {
    id: 'general_mom',
    label: 'General MOM (สรุปประชุมทั่วไป)',
    description: 'Executive Summary, Key Decisions, Action Items (Owner/Due), Open Questions & Bookmarks',
  },
  {
    id: 'client_discovery',
    label: 'Client Requirement Discovery (เก็บ Requirement ลูกค้า)',
    description: 'Business Goals, Pain Points, User Roles, Feature Requirements, Constraints & Clarifying Questions',
  },
  {
    id: 'standup_sprint',
    label: 'Standup / Sprint Planning (สรุปความคืบหน้า & แตกงาน)',
    description: 'Completed Work, In Progress, Blockers/Risks, New Tasks & Sprint Commitments',
  },
  {
    id: 'tech_review',
    label: 'Technical / Architecture Review (สรุปมติทางเทคนิค)',
    description: 'Problem Context, Trade-offs, Architectural Decisions (ADR), API/DB/UI Impacts & Follow-up Tasks',
  },
];

export const VALID_ENGINES = new Set(['antigravity_native', 'local_whisper', 'gemini_api']);
export const VALID_ANTIGRAVITY_MODELS = new Set(['pro', 'flash', 'flash_lite']);
export const VALID_SOURCES = new Set(['both', 'mic', 'system']);
export const VALID_TEMPLATES = new Set(MEETING_TEMPLATES.map((t) => t.id));
export const LIVE_SPEED_PRESETS = {
  fast: { liveChunkSecondsFast: 30, liveChunkSecondsNative: 60, liveSummaryEveryChunks: 2 },
  balanced: { liveChunkSecondsFast: 60, liveChunkSecondsNative: 120, liveSummaryEveryChunks: 2 },
  saver: { liveChunkSecondsFast: 60, liveChunkSecondsNative: 180, liveSummaryEveryChunks: 3 },
};
export const VALID_LIVE_SPEED_PRESETS = new Set(['fast', 'balanced', 'saver', 'custom']);

const LEGACY_PLUGIN_DATA_DIR = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugin-data',
  'one-geo-survey-skills'
);

export function isStandaloneMode(env = process.env) {
  return String(env?.ALONG_MEETING_STANDALONE || '').trim() === '1';
}

export function isKeychainManagedMode(env = process.env) {
  return String(env?.ALONG_MEETING_KEYCHAIN_MANAGED || '').trim() === '1';
}

export function getDefaultStandaloneLibraryDir(env = process.env) {
  const override = String(env?.ALONG_MEETING_DEFAULT_LIBRARY_DIR || '').trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), 'Documents', 'AlongMeeting');
}

export function resolveMeetingDataDir(pluginDataDir, env = process.env) {
  if (typeof pluginDataDir === 'string' && pluginDataDir.trim() && !pluginDataDir.includes('${PLUGIN_DATA}')) {
    return path.resolve(pluginDataDir.trim());
  }
  const envDataDir = String(env?.ALONG_MEETING_DATA_DIR || '').trim();
  if (envDataDir) {
    return path.resolve(envDataDir);
  }
  if (isStandaloneMode(env) && process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'AlongMeeting');
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'along-meeting');
}

export function getMeetingConfigPath(pluginDataDir) {
  return path.join(resolveMeetingDataDir(pluginDataDir), 'meeting-config.json');
}

export function getDefaultModelsDir(pluginDataDir) {
  return path.join(resolveMeetingDataDir(pluginDataDir), 'models');
}

export function isLiveRecordingSupportedPlatform(platform = process.platform) {
  return platform === 'darwin' || platform === 'win32';
}

export function getNativeRecorderPath(platform = process.platform) {
  const envOverride = String(process.env.ALONG_MEETING_NATIVE_RECORDER_PATH || '').trim();
  if (envOverride) return path.resolve(envOverride);
  if (platform === 'win32') {
    return path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'meeting-audio-capture-win-x64.exe');
  }
  return path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'meeting-audio-capture');
}

export function getNativeRecorderSourcePath(platform = process.platform) {
  if (platform === 'win32') {
    return path.join(REPO_ROOT, 'scripts', 'meeting', 'native-win');
  }
  return path.join(REPO_ROOT, 'scripts', 'meeting', 'native', 'audio-capture.swift');
}

function findExecutable(candidates, platform = process.platform) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (path.isAbsolute(candidate)) {
      if (fs.existsSync(candidate)) return candidate;
      continue;
    }
    const cmd = platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(cmd, [candidate], {
      encoding: 'utf-8',
      timeout: 3000,
      windowsHide: true,
    });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) return first;
    }
  }
  return null;
}

export function detectWhisperBinary(customPath, pluginDataDir, platform = process.platform) {
  const dataDir = resolveMeetingDataDir(pluginDataDir);
  if (platform === 'win32') {
    const candidates = [
      customPath || '',
      process.env.WHISPER_CLI_PATH || '',
      path.join(dataDir, 'bin', 'whisper-cli.exe'),
      path.join(dataDir, 'bin', 'whisper-bin-x64', 'whisper-cli.exe'),
      path.join(LEGACY_PLUGIN_DATA_DIR, 'bin', 'whisper-cli.exe'),
      'whisper-cli.exe',
      'whisper-cli',
      'whisper-cpp.exe',
    ];
    return findExecutable(candidates, platform);
  }
  const candidates = [
    customPath || '',
    process.env.ALONG_MEETING_WHISPER_BIN_PATH || '',
    process.env.WHISPER_CLI_PATH || '',
    ...(platform === 'darwin'
      ? [path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'whisper-cli')]
      : []),
    path.join(dataDir, 'bin', 'whisper-cli'),
    path.join(LEGACY_PLUGIN_DATA_DIR, 'bin', 'whisper-cli'),
    'whisper-cli',
    '/opt/homebrew/bin/whisper-cli',
    '/usr/local/bin/whisper-cli',
    'whisper-cpp',
    '/opt/homebrew/bin/whisper-cpp',
    '/usr/local/bin/whisper-cpp',
  ];
  return findExecutable(candidates, platform);
}

export function detectWhisperModel(pluginDataDir, customPath) {
  const dataModelsDir = getDefaultModelsDir(pluginDataDir);
  const legacyModelsDir = path.join(LEGACY_PLUGIN_DATA_DIR, 'models');
  const candidates = [
    customPath || '',
    process.env.WHISPER_MODEL_PATH || '',
    path.join(dataModelsDir, WHISPER_MODEL_FILENAME),
    path.join(legacyModelsDir, WHISPER_MODEL_FILENAME),
    path.join(os.homedir(), '.cache', 'whisper', WHISPER_MODEL_FILENAME),
    path.join(os.homedir(), '.local', 'share', 'whisper.cpp', WHISPER_MODEL_FILENAME),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      try {
        const stat = fs.statSync(p);
        if (stat.isFile() && stat.size > 10 * 1024 * 1024) return p;
      } catch {
        // ignore
      }
    }
  }
  return null;
}

export function detectAudioConverter(pluginDataDir, platform = process.platform) {
  if (platform === 'darwin' && fs.existsSync('/usr/bin/afconvert')) {
    return { kind: 'afconvert', path: '/usr/bin/afconvert' };
  }
  const dataDir = resolveMeetingDataDir(pluginDataDir);
  const ffmpegCandidates =
    platform === 'win32'
      ? [
          path.join(dataDir, 'bin', 'ffmpeg.exe'),
          'ffmpeg.exe',
          'ffmpeg',
        ]
      : [
          path.join(dataDir, 'bin', 'ffmpeg'),
          'ffmpeg',
          '/opt/homebrew/bin/ffmpeg',
          '/usr/local/bin/ffmpeg',
        ];
  const ffmpeg = findExecutable(ffmpegCandidates, platform);
  if (ffmpeg) {
    return { kind: 'ffmpeg', path: ffmpeg };
  }
  return null;
}

export function detectFfprobe(pluginDataDir, platform = process.platform) {
  const dataDir = resolveMeetingDataDir(pluginDataDir);
  const candidates =
    platform === 'win32'
      ? [
          path.join(dataDir, 'bin', 'ffprobe.exe'),
          'ffprobe.exe',
          'ffprobe',
        ]
      : [
          path.join(dataDir, 'bin', 'ffprobe'),
          'ffprobe',
          '/opt/homebrew/bin/ffprobe',
          '/usr/local/bin/ffprobe',
        ];
  return findExecutable(candidates, platform);
}

export function getDefaultMeetingConfig(env = process.env) {
  const standalone = isStandaloneMode(env);
  const defaultEngine = standalone
    ? (String(env?.GEMINI_API_KEY || '').trim() ? 'gemini_api' : 'local_whisper')
    : 'antigravity_native';
  return {
    configVersion: CONFIG_SCHEMA_VERSION,
    defaultEngine,
    defaultSource: 'both',
    defaultTemplate: 'general_mom',
    defaultLanguage: 'th',
    chunkSeconds: 300,
    liveModeEnabled: false,
    liveSpeedPreset: 'fast',
    liveChunkSecondsFast: 30,
    liveChunkSecondsNative: 60,
    liveSummaryEveryChunks: 2,
    liveAutoFinalPolish: true,
    whisperBinaryPath: '',
    whisperModelPath: '',
    agyCliPath: '',
    agyCliModel: '',
    liveAgyCliModel: '',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    antigravityModel: 'pro',
    pdfOrgName: '',
    pdfLogoPath: '',
    pdfFooterText: '',
    lastProjectPath: '',
    recentProjects: [],
  };
}

function sanitizeRecentProjects(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const norm = normalizeUserDirPath(item.path);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push({
      path: norm,
      name:
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : path.basename(norm) || norm,
      lastOpenedAt:
        typeof item.lastOpenedAt === 'string' && item.lastOpenedAt.trim()
          ? item.lastOpenedAt.trim()
          : new Date().toISOString(),
      pinned: Boolean(item.pinned),
    });
  }
  return sortAndTrimRecentProjects(out);
}

function sortAndTrimRecentProjects(list) {
  const sorted = [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return String(b.lastOpenedAt || '').localeCompare(String(a.lastOpenedAt || ''));
  });
  if (sorted.length <= MAX_RECENT_PROJECTS) return sorted;
  const pinned = sorted.filter((p) => p.pinned);
  const unpinned = sorted.filter((p) => !p.pinned);
  const keepUnpinned = Math.max(0, MAX_RECENT_PROJECTS - pinned.length);
  return [...pinned.slice(0, MAX_RECENT_PROJECTS), ...unpinned.slice(0, keepUnpinned)];
}

export function loadMeetingConfig(pluginDataDir) {
  const defaults = getDefaultMeetingConfig();
  const cfgPath = getMeetingConfigPath(pluginDataDir);
  let sourcePath = cfgPath;
  if (!fs.existsSync(sourcePath)) {
    const legacyCfgPath = path.join(LEGACY_PLUGIN_DATA_DIR, 'meeting-config.json');
    if (!pluginDataDir && fs.existsSync(legacyCfgPath)) {
      sourcePath = legacyCfgPath;
    } else if (
      typeof pluginDataDir === 'string' &&
      pluginDataDir.includes('along-meeting') &&
      fs.existsSync(legacyCfgPath)
    ) {
      sourcePath = legacyCfgPath;
    } else {
      return defaults;
    }
  }
  try {
    const raw = JSON.parse(fs.readFileSync(sourcePath, 'utf-8'));
    const rawVersion = Number(raw.configVersion) || 1;
    // Migrate v1 configs that implicitly persisted the legacy 'local_whisper' default
    const resolvedDefaultEngine =
      rawVersion < CONFIG_SCHEMA_VERSION && raw.defaultEngine === 'local_whisper'
        ? defaults.defaultEngine
        : VALID_ENGINES.has(raw.defaultEngine)
          ? raw.defaultEngine
          : defaults.defaultEngine;
    return {
      ...defaults,
      configVersion: CONFIG_SCHEMA_VERSION,
      defaultEngine: resolvedDefaultEngine,
      defaultSource: VALID_SOURCES.has(raw.defaultSource) ? raw.defaultSource : defaults.defaultSource,
      defaultTemplate: VALID_TEMPLATES.has(raw.defaultTemplate) ? raw.defaultTemplate : defaults.defaultTemplate,
      defaultLanguage: typeof raw.defaultLanguage === 'string' && raw.defaultLanguage.trim()
        ? raw.defaultLanguage.trim()
        : defaults.defaultLanguage,
      chunkSeconds: Number.isFinite(Number(raw.chunkSeconds))
        ? Math.max(30, Math.min(1800, Math.round(Number(raw.chunkSeconds))))
        : defaults.chunkSeconds,
      liveModeEnabled:
        typeof raw.liveModeEnabled === 'boolean' ? raw.liveModeEnabled : defaults.liveModeEnabled,
      liveSpeedPreset: VALID_LIVE_SPEED_PRESETS.has(raw.liveSpeedPreset)
        ? raw.liveSpeedPreset
        : defaults.liveSpeedPreset,
      liveChunkSecondsFast: Number.isFinite(Number(raw.liveChunkSecondsFast))
        ? Math.max(15, Math.min(300, Math.round(Number(raw.liveChunkSecondsFast))))
        : defaults.liveChunkSecondsFast,
      liveChunkSecondsNative: Number.isFinite(Number(raw.liveChunkSecondsNative))
        ? Math.max(30, Math.min(600, Math.round(Number(raw.liveChunkSecondsNative))))
        : defaults.liveChunkSecondsNative,
      liveSummaryEveryChunks: Number.isFinite(Number(raw.liveSummaryEveryChunks))
        ? Math.max(1, Math.min(10, Math.round(Number(raw.liveSummaryEveryChunks))))
        : defaults.liveSummaryEveryChunks,
      liveAutoFinalPolish:
        typeof raw.liveAutoFinalPolish === 'boolean'
          ? raw.liveAutoFinalPolish
          : defaults.liveAutoFinalPolish,
      whisperBinaryPath: typeof raw.whisperBinaryPath === 'string' ? raw.whisperBinaryPath.trim() : '',
      whisperModelPath: typeof raw.whisperModelPath === 'string' ? raw.whisperModelPath.trim() : '',
      agyCliPath: typeof raw.agyCliPath === 'string' ? raw.agyCliPath.trim() : '',
      agyCliModel: typeof raw.agyCliModel === 'string' ? raw.agyCliModel.trim() : '',
      liveAgyCliModel: typeof raw.liveAgyCliModel === 'string' ? raw.liveAgyCliModel.trim() : '',
      geminiApiKey: typeof raw.geminiApiKey === 'string' ? raw.geminiApiKey.trim() : '',
      geminiModel: typeof raw.geminiModel === 'string' && raw.geminiModel.trim()
        ? raw.geminiModel.trim()
        : defaults.geminiModel,
      antigravityModel: VALID_ANTIGRAVITY_MODELS.has(raw.antigravityModel)
        ? raw.antigravityModel
        : defaults.antigravityModel,
      pdfOrgName: typeof raw.pdfOrgName === 'string' ? raw.pdfOrgName.trim() : '',
      pdfLogoPath: typeof raw.pdfLogoPath === 'string' ? raw.pdfLogoPath.trim() : '',
      pdfFooterText: typeof raw.pdfFooterText === 'string' ? raw.pdfFooterText.trim() : '',
      lastProjectPath:
        typeof raw.lastProjectPath === 'string' ? normalizeUserDirPath(raw.lastProjectPath) || '' : '',
      recentProjects: sanitizeRecentProjects(raw.recentProjects),
    };
  } catch {
    return defaults;
  }
}

export function saveMeetingConfig(pluginDataDir, patch) {
  const current = loadMeetingConfig(pluginDataDir);
  const next = { ...current, configVersion: CONFIG_SCHEMA_VERSION };

  if (patch && typeof patch === 'object') {
    if (VALID_ENGINES.has(patch.defaultEngine)) next.defaultEngine = patch.defaultEngine;
    if (VALID_SOURCES.has(patch.defaultSource)) next.defaultSource = patch.defaultSource;
    if (VALID_TEMPLATES.has(patch.defaultTemplate)) next.defaultTemplate = patch.defaultTemplate;
    if (typeof patch.defaultLanguage === 'string' && patch.defaultLanguage.trim()) {
      next.defaultLanguage = patch.defaultLanguage.trim();
    }
    if (patch.chunkSeconds !== undefined && Number.isFinite(Number(patch.chunkSeconds))) {
      next.chunkSeconds = Math.max(30, Math.min(1800, Math.round(Number(patch.chunkSeconds))));
    }
    if (typeof patch.liveModeEnabled === 'boolean') {
      next.liveModeEnabled = patch.liveModeEnabled;
    }
    if (VALID_LIVE_SPEED_PRESETS.has(patch.liveSpeedPreset)) {
      next.liveSpeedPreset = patch.liveSpeedPreset;
      const presetVals = LIVE_SPEED_PRESETS[patch.liveSpeedPreset];
      if (presetVals) {
        if (patch.liveChunkSecondsFast === undefined) next.liveChunkSecondsFast = presetVals.liveChunkSecondsFast;
        if (patch.liveChunkSecondsNative === undefined) next.liveChunkSecondsNative = presetVals.liveChunkSecondsNative;
        if (patch.liveSummaryEveryChunks === undefined) next.liveSummaryEveryChunks = presetVals.liveSummaryEveryChunks;
      }
    }
    if (patch.liveChunkSecondsFast !== undefined && Number.isFinite(Number(patch.liveChunkSecondsFast))) {
      next.liveChunkSecondsFast = Math.max(15, Math.min(300, Math.round(Number(patch.liveChunkSecondsFast))));
    }
    if (patch.liveChunkSecondsNative !== undefined && Number.isFinite(Number(patch.liveChunkSecondsNative))) {
      next.liveChunkSecondsNative = Math.max(30, Math.min(600, Math.round(Number(patch.liveChunkSecondsNative))));
    }
    if (patch.liveSummaryEveryChunks !== undefined && Number.isFinite(Number(patch.liveSummaryEveryChunks))) {
      next.liveSummaryEveryChunks = Math.max(1, Math.min(10, Math.round(Number(patch.liveSummaryEveryChunks))));
    }
    if (typeof patch.liveAutoFinalPolish === 'boolean') {
      next.liveAutoFinalPolish = patch.liveAutoFinalPolish;
    }
    if (typeof patch.whisperBinaryPath === 'string') {
      next.whisperBinaryPath = patch.whisperBinaryPath.trim();
    }
    if (typeof patch.whisperModelPath === 'string') {
      next.whisperModelPath = patch.whisperModelPath.trim();
    }
    if (typeof patch.agyCliPath === 'string') {
      next.agyCliPath = patch.agyCliPath.trim();
    }
    if (typeof patch.agyCliModel === 'string') {
      next.agyCliModel = patch.agyCliModel.trim();
    }
    if (typeof patch.liveAgyCliModel === 'string') {
      next.liveAgyCliModel = patch.liveAgyCliModel.trim();
    }
    if (typeof patch.geminiApiKey === 'string') {
      // Allow explicit empty string to clear; ignore masked placeholder
      if (!patch.geminiApiKey.includes('••••')) {
        if (isKeychainManagedMode()) {
          // Never write plaintext API key to JSON when managed by macOS Keychain
          next.geminiApiKey = '';
        } else {
          next.geminiApiKey = patch.geminiApiKey.trim();
        }
      }
    }
    if (typeof patch.geminiModel === 'string' && patch.geminiModel.trim()) {
      next.geminiModel = patch.geminiModel.trim();
    }
    if (VALID_ANTIGRAVITY_MODELS.has(patch.antigravityModel)) {
      next.antigravityModel = patch.antigravityModel;
    }
    if (typeof patch.pdfOrgName === 'string') {
      next.pdfOrgName = patch.pdfOrgName.trim();
    }
    if (typeof patch.pdfLogoPath === 'string') {
      next.pdfLogoPath = patch.pdfLogoPath.trim();
    }
    if (typeof patch.pdfFooterText === 'string') {
      next.pdfFooterText = patch.pdfFooterText.trim();
    }
    if (typeof patch.lastProjectPath === 'string') {
      next.lastProjectPath = patch.lastProjectPath.trim()
        ? normalizeUserDirPath(patch.lastProjectPath) || ''
        : '';
    }
    if (Array.isArray(patch.recentProjects)) {
      next.recentProjects = sanitizeRecentProjects(patch.recentProjects);
    }
  }

  const cfgPath = getMeetingConfigPath(pluginDataDir);
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(cfgPath, 0o600);
  } catch {
    // Windows chmod no-op
  }
  return next;
}

export function resolveEffectiveGeminiKey(config) {
  return (config?.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
}

export function redactMeetingConfigForUi(config, pluginDataDir) {
  const effectiveKey = resolveEffectiveGeminiKey(config);
  const detectedBin = detectWhisperBinary(config.whisperBinaryPath, pluginDataDir);
  const detectedModel = detectWhisperModel(pluginDataDir, config.whisperModelPath);
  const detectedAgy = detectAgyCli(config.agyCliPath);
  return {
    defaultEngine: config.defaultEngine,
    defaultSource: config.defaultSource,
    defaultTemplate: config.defaultTemplate,
    defaultLanguage: config.defaultLanguage,
    chunkSeconds: config.chunkSeconds,
    liveModeEnabled: Boolean(config.liveModeEnabled),
    liveSpeedPreset: VALID_LIVE_SPEED_PRESETS.has(config.liveSpeedPreset)
      ? config.liveSpeedPreset
      : 'fast',
    liveChunkSecondsFast: config.liveChunkSecondsFast ?? 30,
    liveChunkSecondsNative: config.liveChunkSecondsNative ?? 60,
    liveSummaryEveryChunks: config.liveSummaryEveryChunks ?? 2,
    liveAutoFinalPolish: config.liveAutoFinalPolish !== false,
    whisperBinaryPath: config.whisperBinaryPath,
    whisperModelPath: config.whisperModelPath,
    agyCliPath: config.agyCliPath || '',
    agyCliModel: config.agyCliModel || '',
    liveAgyCliModel: config.liveAgyCliModel || '',
    detectedWhisperBinary: detectedBin,
    detectedWhisperModel: detectedModel,
    detectedAgyCli: detectedAgy,
    hasGeminiApiKey: Boolean(effectiveKey),
    geminiApiKeyMasked: effectiveKey
      ? `${effectiveKey.slice(0, 4)}••••${effectiveKey.slice(-4)}`
      : '',
    geminiModel: config.geminiModel,
    antigravityModel: config.antigravityModel || 'pro',
    pdfOrgName: config.pdfOrgName || '',
    pdfLogoPath: config.pdfLogoPath || '',
    pdfFooterText: config.pdfFooterText || '',
  };
}

export function recordRecentProject(pluginDataDir, projectPath) {
  const norm = normalizeUserDirPath(projectPath);
  if (!norm || !isExistingDirectory(norm)) return loadMeetingConfig(pluginDataDir);

  const current = loadMeetingConfig(pluginDataDir);
  const existing = (current.recentProjects || []).find((p) => p.path === norm);
  const rest = (current.recentProjects || []).filter((p) => p.path !== norm);
  const entry = {
    path: norm,
    name: path.basename(norm) || norm,
    lastOpenedAt: new Date().toISOString(),
    pinned: Boolean(existing?.pinned),
  };

  try {
    return saveMeetingConfig(pluginDataDir, {
      lastProjectPath: norm,
      recentProjects: sortAndTrimRecentProjects([entry, ...rest]),
    });
  } catch {
    return current;
  }
}

export function manageRecentProject(pluginDataDir, { action, projectPath }) {
  const norm = normalizeUserDirPath(projectPath);
  if (!norm) return loadMeetingConfig(pluginDataDir);

  const current = loadMeetingConfig(pluginDataDir);
  const list = [...(current.recentProjects || [])];
  const idx = list.findIndex((p) => p.path === norm);

  if (action === 'remove') {
    const nextList = list.filter((p) => p.path !== norm);
    let nextLast = current.lastProjectPath;
    if (nextLast === norm) {
      const nextExisting = nextList.find((p) => isExistingDirectory(p.path));
      nextLast = nextExisting ? nextExisting.path : '';
    }
    return saveMeetingConfig(pluginDataDir, {
      lastProjectPath: nextLast,
      recentProjects: nextList,
    });
  }

  if (action === 'pin' || action === 'unpin') {
    const pinned = action === 'pin';
    if (idx >= 0) {
      list[idx] = { ...list[idx], pinned };
    } else if (isExistingDirectory(norm)) {
      list.unshift({
        path: norm,
        name: path.basename(norm) || norm,
        lastOpenedAt: new Date().toISOString(),
        pinned,
      });
    }
    return saveMeetingConfig(pluginDataDir, {
      recentProjects: sortAndTrimRecentProjects(list),
    });
  }

  return current;
}

export function listEnrichedRecentProjects(pluginDataDir, currentProjectPath) {
  const config = loadMeetingConfig(pluginDataDir);
  const resolvedCurrent = normalizeUserDirPath(currentProjectPath || '');
  return (config.recentProjects || []).map((item) => {
    const exists = isExistingDirectory(item.path);
    return {
      path: item.path,
      name: item.name || path.basename(item.path) || item.path,
      lastOpenedAt: item.lastOpenedAt,
      pinned: Boolean(item.pinned),
      exists,
      meetingCount: exists ? countProjectMeetings(item.path) : 0,
      isCurrent: Boolean(resolvedCurrent && resolvedCurrent === item.path),
    };
  });
}

export function resolveInitialProjectPath(pluginDataDir, env = process.env) {
  const config = loadMeetingConfig(pluginDataDir);
  if (config.lastProjectPath && isExistingDirectory(config.lastProjectPath)) {
    return config.lastProjectPath;
  }
  for (const item of config.recentProjects || []) {
    if (item.path && isExistingDirectory(item.path)) {
      return item.path;
    }
  }
  if (isStandaloneMode(env)) {
    const libraryDir = getDefaultStandaloneLibraryDir(env);
    try {
      fs.mkdirSync(libraryDir, { recursive: true });
      return libraryDir;
    } catch {
      // Fall through to cwd if library dir cannot be created
    }
  }
  return process.cwd();
}
