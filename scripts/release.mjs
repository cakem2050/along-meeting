#!/usr/bin/env node
/**
 * Release automation for Along Meeting plugin:
 * - Bumps SemVer across plugin.json, package.json, apps/meeting-studio/package.json (+ lockfile)
 * - Rebuilds UI bundle (injecting synced version) and runs typecheck, lint, tests, version check & agy validate
 * - Generates/updates CHANGELOG.md supporting both Conventional Commits & [Action]: commit styles
 * - Optionally creates `[Release]: vX.Y.Z` commit and annotated `vX.Y.Z` git tag (never auto-pushes)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

const VERSION_JSON_PATHS = [
  'plugin.json',
  'package.json',
  'apps/meeting-studio/package.json',
];

export function bumpSemver(current, target) {
  const match = SEMVER_RE.exec(String(current || '').trim());
  if (!match) {
    throw new Error(`Current version "${current}" is not valid SemVer.`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (target === 'major') return `${major + 1}.0.0`;
  if (target === 'minor') return `${major}.${minor + 1}.0`;
  if (target === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (SEMVER_RE.test(target)) return target;

  throw new Error(
    `Invalid bump target "${target}". Use "patch", "minor", "major", or an explicit SemVer like "1.2.0".`
  );
}

export function classifyCommit(subject) {
  const trimmed = String(subject || '').trim();
  if (!trimmed) return null;

  // Skip release commits themselves
  if (/^(\[Release\]:|chore\(release\):|release:)/i.test(trimmed)) {
    return null;
  }

  // Team bracket format: [Add]:, [Fix]:, [Edit]:, [Refactor]:, [Delete]:
  const bracketMatch = /^\[([A-Za-z]+)\]:\s*(.+)$/.exec(trimmed);
  if (bracketMatch) {
    const action = bracketMatch[1].toLowerCase();
    const message = bracketMatch[2].trim();
    if (action === 'add') return { section: 'Added', message };
    if (action === 'fix') return { section: 'Fixed', message };
    if (action === 'delete' || action === 'remove') return { section: 'Removed', message };
    if (action === 'edit' || action === 'refactor' || action === 'update') {
      return { section: 'Changed', message };
    }
    return { section: 'Changed', message };
  }

  // Conventional Commits: feat:, fix:, docs:, refactor:, perf:, chore:, etc.
  const convMatch = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i.exec(trimmed);
  if (convMatch) {
    const type = convMatch[1].toLowerCase();
    const scope = convMatch[2] ? `**${convMatch[2]}:** ` : '';
    const breaking = convMatch[3] ? '**BREAKING:** ' : '';
    const message = `${breaking}${scope}${convMatch[4].trim()}`;
    if (type === 'feat') return { section: 'Added', message };
    if (type === 'fix') return { section: 'Fixed', message };
    if (type === 'docs') return { section: 'Documentation', message };
    if (type === 'revert') return { section: 'Removed', message };
    return { section: 'Changed', message };
  }

  return { section: 'Changed', message: trimmed };
}

export function buildChangelogSection(version, dateStr, commits) {
  const order = ['Added', 'Changed', 'Fixed', 'Documentation', 'Removed'];
  const groups = new Map(order.map((name) => [name, []]));
  const seen = new Set();

  for (const rawSubject of commits) {
    const item = classifyCommit(rawSubject);
    if (!item) continue;
    const dedupeKey = `${item.section}:${item.message.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    groups.get(item.section).push(item.message);
  }

  const lines = [`## [${version}] - ${dateStr}`, ''];
  let hasEntries = false;
  for (const section of order) {
    const items = groups.get(section);
    if (!items || items.length === 0) continue;
    hasEntries = true;
    lines.push(`### ${section}`, '');
    for (const msg of items) {
      lines.push(`- ${msg}`);
    }
    lines.push('');
  }

  if (!hasEntries) {
    lines.push('### Changed', '', `- Release v${version}`, '');
  }

  return lines.join('\n').trimEnd();
}

export function insertChangelogSection(existingContent, newSection, version) {
  const versionHeadingRe = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm');
  if (versionHeadingRe.test(existingContent)) {
    throw new Error(`CHANGELOG.md already contains an entry for [${version}].`);
  }

  const header = [
    '# Changelog',
    '',
    'All notable changes to **Along Meeting** are documented in this file.',
    'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),',
    'and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).',
    '',
    '## [Unreleased]',
    '',
  ].join('\n');

  if (!existingContent || !existingContent.trim()) {
    return `${header}${newSection}\n`;
  }

  const unreleasedMarker = /^## \[Unreleased\]\s*$/m;
  const match = unreleasedMarker.exec(existingContent);
  if (match) {
    const insertAt = match.index + match[0].length;
    const before = existingContent.slice(0, insertAt).replace(/\s*$/, '');
    const after = existingContent.slice(insertAt).replace(/^\s*/, '');
    return `${before}\n\n${newSection}\n${after ? `\n${after}` : ''}`;
  }

  const firstReleaseRe = /^## \[/m;
  const firstRelease = firstReleaseRe.exec(existingContent);
  if (firstRelease) {
    const before = existingContent.slice(0, firstRelease.index).replace(/\s*$/, '');
    const after = existingContent.slice(firstRelease.index);
    return `${before}\n\n${newSection}\n\n${after}`;
  }

  return `${existingContent.trimEnd()}\n\n${newSection}\n`;
}

function runGit(args, { allowFailure = false } = {}) {
  const res = spawnSync('git', args, { cwd: ROOT, encoding: 'utf-8' });
  if (res.status !== 0 && !allowFailure) {
    throw new Error(`git ${args.join(' ')} failed: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return { status: res.status ?? 1, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function runStep(label, cmd, args) {
  console.log(`\n▶ ${label}...`);
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status ?? 1}`);
  }
}

function updateJsonVersion(relPath, nextVersion, { lockfile = false } = {}) {
  const absPath = path.join(ROOT, relPath);
  if (!fs.existsSync(absPath)) return false;
  const parsed = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
  parsed.version = nextVersion;
  if (lockfile && parsed.packages && parsed.packages['']) {
    parsed.packages[''].version = nextVersion;
  }
  fs.writeFileSync(absPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf-8');
  return true;
}

function printUsage() {
  console.log(`Usage: npm run release -- <patch|minor|major|X.Y.Z> [options]

Options:
  --dry-run        Preview version bump and CHANGELOG entry without writing files or tagging
  --no-commit      Update files, rebuild UI, validate, and update CHANGELOG.md without git commit/tag
  --skip-build     Skip rebuilding UI bundle (apps/meeting-studio/dist/index.html)
  --skip-tests     Skip typecheck, lint, and tests
  --skip-validate  Skip "agy plugin validate --strict ."
  --allow-dirty    Allow running with uncommitted working tree changes
  -h, --help       Show this help
`);
}

function parseCliArgs(argv) {
  const flags = {
    dryRun: false,
    noCommit: false,
    skipBuild: false,
    skipTests: false,
    skipValidate: false,
    allowDirty: false,
    help: false,
  };
  let target = null;

  for (const arg of argv) {
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--no-commit') flags.noCommit = true;
    else if (arg === '--skip-build') flags.skipBuild = true;
    else if (arg === '--skip-tests') flags.skipTests = true;
    else if (arg === '--skip-validate') flags.skipValidate = true;
    else if (arg === '--allow-dirty') flags.allowDirty = true;
    else if (arg === '-h' || arg === '--help') flags.help = true;
    else if (!arg.startsWith('-') && !target) target = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  return { target, flags };
}

function main() {
  const { target, flags } = parseCliArgs(process.argv.slice(2));
  if (flags.help || !target) {
    printUsage();
    process.exit(flags.help ? 0 : 1);
  }

  const pluginJsonPath = path.join(ROOT, 'plugin.json');
  const currentVersion = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf-8')).version;
  const nextVersion = bumpSemver(currentVersion, target);
  const tagName = `v${nextVersion}`;

  if (!flags.dryRun && !flags.noCommit && !flags.allowDirty) {
    const status = runGit(['status', '--porcelain']).stdout;
    if (status) {
      throw new Error(
        'Working tree is not clean. Commit/stash your changes first, or pass --no-commit / --allow-dirty.'
      );
    }
  }

  const existingTag = runGit(['tag', '-l', tagName]).stdout;
  if (existingTag === tagName) {
    throw new Error(`Git tag "${tagName}" already exists.`);
  }

  const latestTagRes = runGit(['describe', '--tags', '--abbrev=0', '--match', 'v*'], { allowFailure: true });
  const commitRange = latestTagRes.status === 0 && latestTagRes.stdout ? `${latestTagRes.stdout}..HEAD` : 'HEAD';
  const rawLog = runGit(['log', commitRange, '--pretty=format:%s'], { allowFailure: true }).stdout;
  const commits = rawLog ? rawLog.split('\n').filter(Boolean) : [];

  const today = new Date().toISOString().slice(0, 10);
  const changelogSection = buildChangelogSection(nextVersion, today, commits);

  console.log(`Release plan: v${currentVersion} -> ${tagName}`);
  console.log(`Commit range: ${commitRange} (${commits.length} commit${commits.length === 1 ? '' : 's'})`);
  console.log('\n--- CHANGELOG preview ---\n' + changelogSection + '\n-------------------------');

  if (flags.dryRun) {
    console.log('\n[dry-run] No files modified, no commit or tag created.');
    return;
  }

  for (const relPath of VERSION_JSON_PATHS) {
    updateJsonVersion(relPath, nextVersion);
  }
  updateJsonVersion('apps/meeting-studio/package-lock.json', nextVersion, { lockfile: true });

  const changelogPath = path.join(ROOT, 'CHANGELOG.md');
  const existingChangelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf-8') : '';
  const updatedChangelog = insertChangelogSection(existingChangelog, changelogSection, nextVersion);
  fs.writeFileSync(changelogPath, updatedChangelog, 'utf-8');

  if (!flags.skipBuild) {
    runStep('Build UI bundle (syncs __ALONG_MEETING_VERSION__)', 'npm', ['run', 'build:ui']);
  }

  if (!flags.skipTests) {
    runStep('Typecheck UI', 'npm', ['run', 'typecheck']);
    runStep('Lint UI', 'npm', ['run', 'lint']);
    runStep('Run server & UI tests', 'npm', ['test']);
  }

  runStep('Verify version alignment across manifests', 'node', ['scripts/check-version.mjs']);

  if (!flags.skipValidate) {
    const agyCheck = spawnSync('agy', ['--help'], { encoding: 'utf-8' });
    if (agyCheck.status === 0) {
      runStep('Validate Antigravity plugin (--strict)', 'agy', ['plugin', 'validate', '--strict', '.']);
    } else {
      console.log('\n⚠ Skipping `agy plugin validate`: `agy` CLI not found in PATH.');
    }
  }

  if (flags.noCommit) {
    console.log(`\n✔ Prepared release ${tagName} without committing. Review with \`git diff\`.`);
    return;
  }

  const filesToStage = [
    ...VERSION_JSON_PATHS,
    'apps/meeting-studio/package-lock.json',
    'apps/meeting-studio/dist/index.html',
    'CHANGELOG.md',
  ].filter((rel) => fs.existsSync(path.join(ROOT, rel)));

  runGit(['add', ...filesToStage]);
  runGit(['commit', '-m', `[Release]: ${tagName}`]);
  runGit(['tag', '-a', tagName, '-m', `Release ${tagName}`]);

  console.log(`\n✔ Created commit "[Release]: ${tagName}" and annotated tag "${tagName}".`);
  console.log('\nNext step — push commit and tag to trigger GitHub Release:');
  console.log('  git push origin main --follow-tags');
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(`\n✗ Release failed: ${err.message}`);
    process.exit(1);
  }
}
