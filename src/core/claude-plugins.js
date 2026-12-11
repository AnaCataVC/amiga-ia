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

// Claude Code cannot disable one plugin's hooks while keeping its skills and agents, so the hooks
// ship as a plugin of their own that an install can leave out (ADR-029).
const HOOKS_PLUGIN_NAME = 'amiga-ia-hooks';
const HOOKS_PLUGIN_ID = `${HOOKS_PLUGIN_NAME}@${MARKETPLACE_NAME}`;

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
// The hooks plugin follows `withHooks`, which defaults to installed so an update keeps the guards.
function syncClaudePlugins(cli, selectedPacks, allPacks, packageRoot = PACKAGE_ROOT, { withHooks = true } = {}) {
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
  if (withHooks) {
    const result = cli.run(['plugin', 'install', HOOKS_PLUGIN_ID]);
    if (result.ok) installed.push(HOOKS_PLUGIN_ID); else failures.push({ id: HOOKS_PLUGIN_ID, stderr: result.stderr });
  }

  const present = new Set(installedAmigaPluginIds(cli) || []);
  const removed = [];
  if (!withHooks && present.has(HOOKS_PLUGIN_ID)) {
    const result = cli.run(['plugin', 'uninstall', HOOKS_PLUGIN_ID]);
    if (result.ok) removed.push(HOOKS_PLUGIN_ID); else failures.push({ id: HOOKS_PLUGIN_ID, stderr: result.stderr });
  }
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
  for (const id of [HOOKS_PLUGIN_ID, ...ordered.map(pluginIdForPack)]) {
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
  HOOKS_PLUGIN_NAME,
  HOOKS_PLUGIN_ID,
  createClaudeCli,
  isClaudeCliAvailable,
  installedAmigaPluginIds,
  ensureMarketplace,
  syncClaudePlugins,
  removeClaudePlugins
};
