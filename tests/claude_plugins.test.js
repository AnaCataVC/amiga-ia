const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  MARKETPLACE_NAME,
  PLUGINS_DIR,
  HOOKS_PLUGIN_NAME,
  buildClaudePlugins,
  buildCapabilityIndex,
  pluginNameForPack,
  rewriteForPlugin
} = require('../scripts/build-claude-plugins');
const { loadRegistry } = require('../src/core/registry');

const rootDir = path.resolve(__dirname, '..');
const pluginsRoot = path.join(rootDir, PLUGINS_DIR);
const registry = loadRegistry();
const index = buildCapabilityIndex(registry);

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(entry => {
    const full = path.join(dir, entry);
    return fs.statSync(full).isDirectory() ? listFiles(full, base) : [path.relative(base, full).replace(/\\/g, '/')];
  }).sort();
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

describe('Claude Code plugins (ADR-028)', () => {
  // Reads the committed output without rebuilding it, so a forgotten `npm run build` fails here.
  test('committed plugins and marketplace match a fresh build', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-claude-plugins-'));
    try {
      fs.copyFileSync(path.join(rootDir, 'package.json'), path.join(tempRoot, 'package.json'));
      for (const dir of ['skills', 'agents', path.join('hooks', 'scripts')]) {
        fs.cpSync(path.join(rootDir, dir), path.join(tempRoot, dir), { recursive: true });
      }
      buildClaudePlugins(tempRoot);

      const expected = path.join(tempRoot, PLUGINS_DIR);
      assert.deepStrictEqual(listFiles(pluginsRoot), listFiles(expected));
      for (const file of listFiles(expected)) {
        assert.strictEqual(
          fs.readFileSync(path.join(pluginsRoot, file), 'utf8'),
          fs.readFileSync(path.join(expected, file), 'utf8'),
          `${file} is stale: run npm run build`
        );
      }
      assert.strictEqual(
        fs.readFileSync(path.join(rootDir, '.claude-plugin', 'marketplace.json'), 'utf8'),
        fs.readFileSync(path.join(tempRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test('the marketplace lists one plugin per pack plus the hooks plugin, and all depend on the core plugin', () => {
    const pkg = readJson(path.join(rootDir, 'package.json'));
    const marketplace = readJson(path.join(rootDir, '.claude-plugin', 'marketplace.json'));
    assert.strictEqual(marketplace.name, MARKETPLACE_NAME);

    const packIds = Object.keys(registry.packs);
    assert.deepStrictEqual(marketplace.plugins.map(p => p.name).sort(), [...packIds.map(pluginNameForPack), HOOKS_PLUGIN_NAME].sort());

    const hooksManifest = readJson(path.join(pluginsRoot, HOOKS_PLUGIN_NAME, '.claude-plugin', 'plugin.json'));
    assert.strictEqual(hooksManifest.name, HOOKS_PLUGIN_NAME);
    assert.strictEqual(hooksManifest.version, pkg.version);
    assert.deepStrictEqual(hooksManifest.dependencies, ['amiga-ia']);
    assert.deepStrictEqual(listFiles(path.join(pluginsRoot, HOOKS_PLUGIN_NAME)).filter(f => !f.startsWith('hooks/') && !f.startsWith('.claude-plugin/')), []);

    for (const packId of packIds) {
      const name = pluginNameForPack(packId);
      const entry = marketplace.plugins.find(p => p.name === name);
      assert.ok(fs.existsSync(path.join(rootDir, entry.source, '.claude-plugin', 'plugin.json')), `${entry.source} must hold a manifest`);

      const manifest = readJson(path.join(pluginsRoot, name, '.claude-plugin', 'plugin.json'));
      assert.strictEqual(manifest.name, name);
      assert.strictEqual(manifest.version, pkg.version);
      assert.deepStrictEqual(manifest.dependencies, packId === 'essential' ? undefined : ['amiga-ia']);

      const pack = registry.packs[packId];
      assert.deepStrictEqual(listFiles(path.join(pluginsRoot, name, 'skills')).filter(f => f.endsWith('/SKILL.md')).map(f => f.split('/')[0]).sort(), [...(pack.skills || [])].sort());
      assert.deepStrictEqual(listFiles(path.join(pluginsRoot, name, 'agents')).map(f => f.replace(/\.md$/, '')).sort(), [...(pack.agents || [])].sort());
    }
  });

  test('every reference resolves inside its plugin or names a capability of another plugin', () => {
    const capabilityNames = [...index.keys()];
    for (const pluginName of fs.readdirSync(pluginsRoot)) {
      const pluginDir = path.join(pluginsRoot, pluginName);
      for (const file of listFiles(pluginDir).filter(f => f.endsWith('.md') || f.endsWith('.js'))) {
        const lines = fs.readFileSync(path.join(pluginDir, file), 'utf8').split('\n');
        lines.forEach((line, i) => {
          const where = `${pluginName}/${file}:${i + 1}`;
          for (const [, rel] of line.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) {
            assert.ok(fs.existsSync(path.join(pluginDir, rel)), `${where} points at missing ${rel}`);
          }
          for (const [, plugin, name] of line.matchAll(/(amiga-ia(?:-[a-z]+)?):(ami-[a-z0-9-]+)/g)) {
            assert.ok(index.has(name), `${where} names unknown ${name}`);
            assert.strictEqual(plugin, pluginNameForPack(index.get(name).pack), `${where} uses the wrong plugin for ${name}`);
          }
          assert.doesNotMatch(line, /(?<![\w:/.{}-])(?:skills\/ami-[a-z0-9-]+\/SKILL\.md|agents\/ami-[a-z0-9-]+\.md)/, `${where} keeps a repo-relative path`);
          if (/^name:\s/.test(line)) return;
          for (const name of capabilityNames) {
            assert.doesNotMatch(line, new RegExp(`(?<![\\w:/.-])${name}(?![\\w-])`), `${where} keeps the bare name ${name}`);
          }
        });
      }
    }
  });

  // ADR-029: Claude Code cannot disable one plugin's hooks, so only a hooks-only plugin can be declined.
  test('only the hooks plugin ships hooks, in exec form from the plugin root', () => {
    for (const pluginName of fs.readdirSync(pluginsRoot)) {
      const hooksDir = path.join(pluginsRoot, pluginName, 'hooks');
      assert.strictEqual(fs.existsSync(hooksDir), pluginName === HOOKS_PLUGIN_NAME, pluginName);
    }
    const config = readJson(path.join(pluginsRoot, HOOKS_PLUGIN_NAME, 'hooks', 'hooks.json'));
    const entries = Object.values(config.hooks).flat().flatMap(group => group.hooks);
    assert.ok(entries.length > 0);
    for (const entry of entries) {
      assert.strictEqual(entry.command, 'node');
      assert.strictEqual(entry.shell, undefined);
      assert.match(entry.args[0], /^\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/scripts\/ami-[a-z-]+\.js$/);
      assert.deepStrictEqual(entry.args.slice(1), ['--platform', 'claude']);
    }
  });
});

describe('rewriteForPlugin', () => {
  test('a same-pack path becomes a plugin-root path and keeps its code span', () => {
    const out = rewriteForPlugin('view `skills/ami-research-context/SKILL.md` first', 'essential', index, 'x.md');
    assert.strictEqual(out, 'view `${CLAUDE_PLUGIN_ROOT}/skills/ami-research-context/SKILL.md` first');
  });

  test('a cross-pack path becomes the namespaced name with the code span on the name', () => {
    assert.strictEqual(
      rewriteForPlugin('read `skills/ami-design-ux/SKILL.md` now', 'essential', index, 'x.md'),
      'read the `amiga-ia-ui:ami-design-ux` skill now'
    );
    assert.strictEqual(
      rewriteForPlugin('see agents/ami-cleanroom-builder.md', 'essential', index, 'x.md'),
      'see the amiga-ia-cleanroom:ami-cleanroom-builder agent'
    );
  });

  test('bare names are namespaced except the frontmatter name line', () => {
    const out = rewriteForPlugin('---\nname: ami-plan-feature\ndescription: NOT for ami-architect-project\n---\nuse ami-cleanroom-tester', 'essential', index, 'x.md');
    assert.strictEqual(out, '---\nname: ami-plan-feature\ndescription: NOT for amiga-ia:ami-architect-project\n---\nuse amiga-ia-cleanroom:ami-cleanroom-tester');
  });

  test('a path to a capability no pack ships fails the build', () => {
    assert.throws(() => rewriteForPlugin('skills/ami-not-a-skill/SKILL.md', 'essential', index, 'x.md'), /unknown capability ami-not-a-skill/);
  });
});
