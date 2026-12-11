const fs = require('fs');
const path = require('path');
const { translateFrontmatter } = require('../adapters/capability_translator');
const { loadRegistry } = require('../src/core/registry');
const { MARKETPLACE_NAME, CORE_PACK, HOOKS_PLUGIN_NAME, pluginNameForPack } = require('../src/core/claude-plugins');

// ADR-028: every pack ships as its own Claude Code plugin from one marketplace in this repository.
const PLUGINS_DIR = path.join('plugins', 'claude');
const HOOK_SCRIPTS = ['ami-pre-tool-use.js', 'ami-post-tool-use.js'];
const COMMAND_MATCHER = 'Bash|PowerShell';
const EDIT_MATCHER = 'Edit|MultiEdit|Write|NotebookEdit';

// Maps every shipped skill and agent to the plugin that carries it.
function buildCapabilityIndex(registry) {
  const index = new Map();
  for (const [packId, pack] of Object.entries(registry.packs)) {
    for (const name of pack.skills || []) index.set(name, { pack: packId, kind: 'skill' });
    for (const name of pack.agents || []) index.set(name, { pack: packId, kind: 'agent' });
  }
  return index;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Claude Code resolves plugin skills and agents only by their namespaced name, and
// ${CLAUDE_PLUGIN_ROOT} reaches only the plugin that contains the file. A reference to a file in
// the same pack becomes a plugin-root path; one into another pack becomes the namespaced name.
function rewriteForPlugin(content, ownPack, index, sourceFile) {
  const namespaced = (name) => `${pluginNameForPack(index.get(name).pack)}:${name}`;
  const lookup = (name) => {
    if (!index.has(name)) throw new Error(`${sourceFile} references unknown capability ${name}`);
    return index.get(name);
  };

  // A code span around a cross-pack path moves onto the namespaced name: "the `x:y` skill".
  const rewritePaths = (input, pathPattern, kind, pluginPath) => input.replace(
    new RegExp(`(^|[^\\w.\\/~-])(\`?)${pathPattern}(\`?)`, 'g'),
    (_, lead, open, name, close) => {
      const quoted = open && close;
      if (lookup(name).pack === ownPack) return `${lead}${open}${pluginPath(name)}${close}`;
      const label = quoted ? `\`${namespaced(name)}\`` : namespaced(name);
      return `${lead}${quoted ? '' : open}the ${label} ${kind}${quoted ? '' : close}`;
    }
  );
  let text = rewritePaths(content, '(?:~\\/\\.agents\\/skills\\/|skills\\/)(ami-[a-z0-9-]+)\\/SKILL\\.md', 'skill',
    name => `\${CLAUDE_PLUGIN_ROOT}/skills/${name}/SKILL.md`);
  text = rewritePaths(text, 'agents\\/(ami-[a-z0-9-]+)\\.md', 'agent',
    name => `\${CLAUDE_PLUGIN_ROOT}/agents/${name}.md`);

  // Bare mentions become namespaced, except the frontmatter `name:` that Claude Code prefixes itself.
  const names = [...index.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const bare = new RegExp(`(?<![\\w:/.-])(${names.join('|')})(?![\\w-])`, 'g');
  return text
    .split('\n')
    .map(line => (/^name:\s/.test(line) ? line : line.replace(bare, name => namespaced(name))))
    .join('\n');
}

// Paths written by the build in progress, so files it no longer produces can be pruned afterwards.
let writtenPaths = new Set();

// Unchanged files are left untouched: tests run in parallel processes and read the committed
// output while another test rebuilds it, so a rebuild must never remove or truncate a file it keeps.
function writeFile(targetPath, content) {
  writtenPaths.add(path.resolve(targetPath));
  const next = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  if (fs.existsSync(targetPath) && fs.readFileSync(targetPath).equals(next)) return;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, next);
}

function pruneUnwritten(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      pruneUnwritten(entryPath);
      if (fs.readdirSync(entryPath).length === 0) fs.rmdirSync(entryPath);
    } else if (!writtenPaths.has(path.resolve(entryPath))) {
      fs.unlinkSync(entryPath);
    }
  }
}

function toClaudeMarkdown(sourcePath, ownPack, index, kind, rootDir) {
  const relPath = path.relative(rootDir, sourcePath).replace(/\\/g, '/');
  let content = fs.readFileSync(sourcePath, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  content = content.replace(/\.gemini\/agents\//g, '.claude/agents/');
  content = translateFrontmatter(content, 'claude', { kind }).replace(/\r\n/g, '\n');
  return rewriteForPlugin(content, ownPack, index, relPath);
}

function copyCapabilityTree(sourceDir, targetDir, ownPack, index, kind, rootDir) {
  for (const entry of fs.readdirSync(sourceDir)) {
    const sourcePath = path.join(sourceDir, entry);
    const targetPath = path.join(targetDir, entry);
    if (fs.statSync(sourcePath).isDirectory()) {
      copyCapabilityTree(sourcePath, targetPath, ownPack, index, kind, rootDir);
    } else if (entry.endsWith('.md')) {
      writeFile(targetPath, toClaudeMarkdown(sourcePath, ownPack, index, kind, rootDir));
    } else {
      writeFile(targetPath, fs.readFileSync(sourcePath));
    }
  }
}

function pluginManifest(pkg, packId, pack, name = pluginNameForPack(packId)) {
  const manifest = {
    name,
    version: pkg.version,
    description: pack.description,
    author: { name: 'Ana Catalina', url: 'https://ana-catalina.com' },
    homepage: 'https://amiga-ia.ana-catalina.com',
    repository: 'https://github.com/AnaCataVC/amiga-ia',
    license: pkg.license || 'MIT',
    keywords: ['amiga-ia', packId]
  };
  if (packId !== CORE_PACK) manifest.dependencies = [pluginNameForPack(CORE_PACK)];
  return manifest;
}

function hooksConfig() {
  const entry = (script) => ({
    type: 'command',
    command: 'node',
    args: [`\${CLAUDE_PLUGIN_ROOT}/hooks/scripts/${script}`, '--platform', 'claude']
  });
  return {
    hooks: {
      PreToolUse: [{ matcher: COMMAND_MATCHER, hooks: [entry('ami-pre-tool-use.js')] }],
      PostToolUse: [{ matcher: EDIT_MATCHER, hooks: [entry('ami-post-tool-use.js')] }]
    }
  };
}

function buildClaudePlugins(rootDir = path.resolve(__dirname, '..')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const registry = loadRegistry();
  const index = buildCapabilityIndex(registry);
  const pluginsRoot = path.join(rootDir, PLUGINS_DIR);

  writtenPaths = new Set();

  const marketplacePlugins = [];
  for (const [packId, pack] of Object.entries(registry.packs)) {
    const pluginName = pluginNameForPack(packId);
    const pluginDir = path.join(pluginsRoot, pluginName);

    for (const skill of pack.skills || []) {
      copyCapabilityTree(path.join(rootDir, 'skills', skill), path.join(pluginDir, 'skills', skill), packId, index, 'skill', rootDir);
    }
    for (const agent of pack.agents || []) {
      const sourcePath = path.join(rootDir, 'agents', `${agent}.md`);
      writeFile(path.join(pluginDir, 'agents', `${agent}.md`), toClaudeMarkdown(sourcePath, packId, index, 'agent', rootDir));
    }

    writeFile(path.join(pluginDir, '.claude-plugin', 'plugin.json'), `${JSON.stringify(pluginManifest(pkg, packId, pack), null, 2)}\n`);
    marketplacePlugins.push({
      name: pluginName,
      source: `./${PLUGINS_DIR.replace(/\\/g, '/')}/${pluginName}`,
      description: pack.description
    });
  }

  // ADR-029: the hooks live in their own plugin, so an install can keep the skills without them.
  const hooksDir = path.join(pluginsRoot, HOOKS_PLUGIN_NAME);
  for (const script of HOOK_SCRIPTS) {
    const source = fs.readFileSync(path.join(rootDir, 'hooks', 'scripts', script), 'utf8').replace(/\r\n/g, '\n');
    writeFile(path.join(hooksDir, 'hooks', 'scripts', script), rewriteForPlugin(source, null, index, `hooks/scripts/${script}`));
  }
  writeFile(path.join(hooksDir, 'hooks', 'hooks.json'), `${JSON.stringify(hooksConfig(), null, 2)}\n`);
  const hooksPack = {
    description: 'Advisory and guard hooks for Claude Code: blocks commits that stage secrets or local machine paths, and flags debug statements, invalid JSON and missing skill frontmatter after edits.'
  };
  writeFile(path.join(hooksDir, '.claude-plugin', 'plugin.json'), `${JSON.stringify(pluginManifest(pkg, 'hooks', hooksPack, HOOKS_PLUGIN_NAME), null, 2)}\n`);
  marketplacePlugins.push({
    name: HOOKS_PLUGIN_NAME,
    source: `./${PLUGINS_DIR.replace(/\\/g, '/')}/${HOOKS_PLUGIN_NAME}`,
    description: hooksPack.description
  });

  const marketplace = {
    name: MARKETPLACE_NAME,
    owner: { name: 'Ana Catalina', url: 'https://ana-catalina.com' },
    description: 'Amiga IA skills, subagents and hooks for Claude Code: one plugin per pack, plus an optional hooks plugin.',
    plugins: marketplacePlugins
  };
  writeFile(path.join(rootDir, '.claude-plugin', 'marketplace.json'), `${JSON.stringify(marketplace, null, 2)}\n`);
  // The output is fully generated, so files from renamed or removed capabilities are dropped.
  pruneUnwritten(pluginsRoot);
  return { pluginsRoot, plugins: marketplacePlugins.map(plugin => plugin.name) };
}

module.exports = {
  MARKETPLACE_NAME,
  PLUGINS_DIR,
  HOOKS_PLUGIN_NAME,
  buildClaudePlugins,
  buildCapabilityIndex,
  pluginNameForPack,
  rewriteForPlugin
};
