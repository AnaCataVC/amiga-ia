const path = require('path');
const { spawnSync } = require('child_process');

// ADR-028: Amiga IA reaches Claude Code as one plugin per pack, served by a marketplace in this
// package. The installer drives the `claude plugin` CLI instead of writing Claude's config itself.
const MARKETPLACE_NAME = 'amiga-ia';
const CORE_PACK = 'essential';
const PACKAGE_ROOT = path.resolve(__dirname, '..', '..');

function pluginNameForPack(packId) {
  return packId === CORE_PACK ? 'amiga-ia' : `amiga-ia-${packId}`;
}

function pluginIdForPack(packId) {
  return `${pluginNameForPack(packId)}@${MARKETPLACE_NAME}`;
}

// A Windows npm install exposes `claude.cmd`, which only a shell can launch.
function quoteForShell(arg) {
  return /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function createClaudeCli({ spawn = spawnSync, binary = 'claude', platform = process.platform } = {}) {
  const run = (args) => {
    let result = spawn(binary, args, { encoding: 'utf8' });
    if (result.error && result.error.code === 'ENOENT' && platform === 'win32') {
      result = spawn(binary, args.map(quoteForShell), { encoding: 'utf8', shell: true });
    }
    return {
      ok: !result.error && result.status === 0,
      stdout: result.stdout || '',
      stderr: result.stderr || (result.error ? result.error.message : '')
    };
  };
  const json = (args) => {
    const result = run(args);
    if (!result.ok) return null;
    try { return JSON.parse(result.stdout); } catch { return null; }
  };
  return { run, json };
}

function isClaudeCliAvailable(cli) {
  return cli.run(['--version']).ok;
}

function installedAmigaPluginIds(cli) {
  const plugins = cli.json(['plugin', 'list', '--json']);
  if (!Array.isArray(plugins)) return null;
  return plugins
    .map(plugin => plugin && plugin.id)
    .filter(id => typeof id === 'string' && id.endsWith(`@${MARKETPLACE_NAME}`));
}

// An existing `amiga-ia` marketplace is refreshed rather than replaced, whatever its source.
function ensureMarketplace(cli, packageRoot = PACKAGE_ROOT) {
  const marketplaces = cli.json(['plugin', 'marketplace', 'list', '--json']);
  const known = Array.isArray(marketplaces) && marketplaces.some(m => m && m.name === MARKETPLACE_NAME);
  const result = known
    ? cli.run(['plugin', 'marketplace', 'update', MARKETPLACE_NAME])
    : cli.run(['plugin', 'marketplace', 'add', packageRoot]);
  return { ok: result.ok, action: known ? 'updated' : 'added', stderr: result.stderr };
}

// Installs the selected packs (core first) and uninstalls the Amiga plugins left unselected
// (optional packs before core, since they depend on it). Never touches other marketplaces.
function syncClaudePlugins(cli, selectedPacks, allPacks, packageRoot = PACKAGE_ROOT) {
  const failures = [];
  const marketplace = ensureMarketplace(cli, packageRoot);
  if (!marketplace.ok) {
    return { ok: false, installed: [], removed: [], failures: [{ id: MARKETPLACE_NAME, stderr: marketplace.stderr }] };
  }

  const selected = new Set(selectedPacks);
  const ordered = [CORE_PACK, ...allPacks.filter(pack => pack !== CORE_PACK)];
  const installed = [];
  for (const pack of ordered.filter(pack => selected.has(pack))) {
    const id = pluginIdForPack(pack);
    const result = cli.run(['plugin', 'install', id]);
    if (result.ok) installed.push(id); else failures.push({ id, stderr: result.stderr });
  }

  const present = new Set(installedAmigaPluginIds(cli) || []);
  const removed = [];
  for (const pack of [...ordered].reverse().filter(pack => !selected.has(pack))) {
    const id = pluginIdForPack(pack);
    if (!present.has(id)) continue;
    const result = cli.run(['plugin', 'uninstall', id]);
    if (result.ok) removed.push(id); else failures.push({ id, stderr: result.stderr });
  }

  return { ok: failures.length === 0, installed, removed, failures };
}

function removeClaudePlugins(cli, allPacks) {
  const present = new Set(installedAmigaPluginIds(cli) || []);
  const ordered = [...allPacks.filter(pack => pack !== CORE_PACK), CORE_PACK];
  const removed = [];
  const failures = [];
  for (const pack of ordered) {
    const id = pluginIdForPack(pack);
    if (!present.has(id)) continue;
    const result = cli.run(['plugin', 'uninstall', id]);
    if (result.ok) removed.push(id); else failures.push({ id, stderr: result.stderr });
  }
  const marketplaces = cli.json(['plugin', 'marketplace', 'list', '--json']);
  if (Array.isArray(marketplaces) && marketplaces.some(m => m && m.name === MARKETPLACE_NAME)) {
    const result = cli.run(['plugin', 'marketplace', 'remove', MARKETPLACE_NAME]);
    if (!result.ok) failures.push({ id: MARKETPLACE_NAME, stderr: result.stderr });
  }
  return { ok: failures.length === 0, removed, failures };
}

module.exports = {
  MARKETPLACE_NAME,
  CORE_PACK,
  PACKAGE_ROOT,
  pluginNameForPack,
  pluginIdForPack,
  createClaudeCli,
  isClaudeCliAvailable,
  installedAmigaPluginIds,
  ensureMarketplace,
  syncClaudePlugins,
  removeClaudePlugins
};
