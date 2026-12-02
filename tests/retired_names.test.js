const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
const { getOwnedAmigaNames, cleanUnselectedPackFiles } = require('../src/core/installer');

// Users who installed before receipts recorded file names can only have a removed or renamed
// skill cleaned up if its name is in registry/retired-names.json. Every name the repo ever
// shipped must therefore stay owned; deleting a skill without registering it fails here.
test('every ami- skill or agent ever shipped stays owned by the installer', (t) => {
  let log;
  try {
    const isShallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: rootDir, encoding: 'utf8' }).trim();
    if (isShallow === 'true') {
      t.skip('shallow clone: git history unavailable, fetch full history to run this check');
      return;
    }
    log = execFileSync('git', ['log', '--all', '--name-only', '--pretty=format:', '--', 'skills', 'agents'], { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    t.skip(`git unavailable: ${err.message}`);
    return;
  }

  const shipped = new Set();
  for (const line of log.split(/\r?\n/)) {
    const match = line.match(/^(?:skills|agents)\/(ami-[^/]+?)(?:\.md)?(?:\/|$)/);
    if (match) shipped.add(match[1]);
  }
  assert.ok(shipped.size > 0, 'expected git history to list ami- skills and agents');

  const owned = getOwnedAmigaNames();
  const missing = [...shipped].filter(name => !owned.has(name)).sort();
  assert.deepStrictEqual(missing, [], `Add these names to registry/retired-names.json: ${missing.join(', ')}`);
});

test('retired names do not overlap names shipped today', () => {
  const retired = JSON.parse(fs.readFileSync(path.join(rootDir, 'registry', 'retired-names.json'), 'utf8')).names;
  const current = new Set([
    ...fs.readdirSync(path.join(rootDir, 'skills')).filter(n => n.startsWith('ami-')),
    ...fs.readdirSync(path.join(rootDir, 'agents')).filter(n => n.startsWith('ami-')).map(n => n.replace(/\.md$/, ''))
  ]);
  assert.deepStrictEqual(retired.filter(name => current.has(name)), []);
});

test('pack cleanup leaves a user-owned ami- skill alone and removes owned leftovers', () => {
  const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'amiga-owned-'));
  for (const name of ['ami-my-own-skill', 'ami-commit-assistant', 'ami-from-old-receipt', 'ami-plan-feature']) {
    fs.mkdirSync(path.join(tmpDir, name));
  }

  const owned = getOwnedAmigaNames({ files: ['skills/ami-from-old-receipt'] });
  const deleted = cleanUnselectedPackFiles(tmpDir, ['ami-plan-feature'], true, owned).sort();

  assert.deepStrictEqual(deleted, ['ami-commit-assistant', 'ami-from-old-receipt']);
  assert.ok(fs.existsSync(path.join(tmpDir, 'ami-my-own-skill')));
  assert.ok(fs.existsSync(path.join(tmpDir, 'ami-plan-feature')));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
