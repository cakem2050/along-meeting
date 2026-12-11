import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bumpSemver,
  buildChangelogSection,
  classifyCommit,
  insertChangelogSection,
} from './release.mjs';

test('bumpSemver handles patch, minor, major, and explicit versions', () => {
  assert.equal(bumpSemver('1.0.0', 'patch'), '1.0.1');
  assert.equal(bumpSemver('1.0.3', 'minor'), '1.1.0');
  assert.equal(bumpSemver('1.4.2', 'major'), '2.0.0');
  assert.equal(bumpSemver('1.0.0', '2.0.0-beta.1'), '2.0.0-beta.1');
  assert.throws(() => bumpSemver('1.0.0', 'invalid'), /Invalid bump target/);
});

test('classifyCommit supports both Conventional Commits and team [Action]: prefixes', () => {
  assert.deepEqual(classifyCommit('feat(recorder): add mute toggle'), {
    section: 'Added',
    message: '**recorder:** add mute toggle',
  });
  assert.deepEqual(classifyCommit('[Add]: support Windows WASAPI loopback'), {
    section: 'Added',
    message: 'support Windows WASAPI loopback',
  });
  assert.deepEqual(classifyCommit('[Fix]: prevent duplicate chunk writes'), {
    section: 'Fixed',
    message: 'prevent duplicate chunk writes',
  });
  assert.deepEqual(classifyCommit('docs: add agy plugin install guide'), {
    section: 'Documentation',
    message: 'add agy plugin install guide',
  });
  assert.deepEqual(classifyCommit('[Delete]: drop unused legacy script'), {
    section: 'Removed',
    message: 'drop unused legacy script',
  });
  assert.equal(classifyCommit('[Release]: v1.0.0'), null);
  assert.equal(classifyCommit('chore(release): v1.0.0'), null);
});

test('buildChangelogSection groups and deduplicates commits cleanly', () => {
  const section = buildChangelogSection('1.1.0', '2026-12-11', [
    'feat: add native windows audio recorder',
    'feat: add native windows audio recorder',
    '[Fix]: handle missing whisper model cleanly',
    '[Release]: v1.0.0',
  ]);
  assert.match(section, /^## \[1\.1\.0\] - 2026-12-11/m);
  assert.match(section, /### Added\n\n- add native windows audio recorder/);
  assert.match(section, /### Fixed\n\n- handle missing whisper model cleanly/);
  assert.doesNotMatch(section, /v1\.0\.0/);
});

test('insertChangelogSection inserts directly below [Unreleased] and rejects duplicates', () => {
  const base = '# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-12-11\n\n### Added\n\n- Initial release\n';
  const nextSection = '## [1.1.0] - 2026-12-12\n\n### Added\n\n- Something new';
  const updated = insertChangelogSection(base, nextSection, '1.1.0');
  const idxUnreleased = updated.indexOf('## [Unreleased]');
  const idxNew = updated.indexOf('## [1.1.0]');
  const idxOld = updated.indexOf('## [1.0.0]');
  assert.ok(idxUnreleased < idxNew && idxNew < idxOld);
  assert.throws(() => insertChangelogSection(updated, nextSection, '1.1.0'), /already contains/);
});
