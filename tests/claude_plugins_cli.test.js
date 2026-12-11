const { test, describe } = require('node:test');
const assert = require('node:assert');

const {
  MARKETPLACE_NAME,
  pluginIdForPack,
  HOOKS_PLUGIN_ID,
  createClaudeCli,
  syncClaudePlugins,
  removeClaudePlugins
} = require('../src/core/claude-plugins');

const PACKS = ['essential', 'cleanroom', 'discovery', 'data', 'ui'];

// A scripted `claude` binary: records every call and answers from in-memory state.
function fakeClaude({ marketplaces = [], plugins = [], failOn = [] } = {}) {
  const state = { marketplaces: [...marketplaces], plugins: [...plugins], calls: [] };
  const spawn = (binary, args) => {
    state.calls.push(args.join(' '));
    const key = args.join(' ');
    if (failOn.some(pattern => key.includes(pattern))) return { status: 1, stdout: '', stderr: `failed: ${key}` };
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    if (key === 'plugin marketplace list --json') return ok(JSON.stringify(state.marketplaces.map(name => ({ name }))));
    if (key === 'plugin list --json') return ok(JSON.stringify(state.plugins.map(id => ({ id }))));
    if (args[1] === 'marketplace' && args[2] === 'add') { state.marketplaces.push(MARKETPLACE_NAME); return ok(); }
    if (args[1] === 'marketplace' && args[2] === 'remove') { state.marketplaces = state.marketplaces.filter(m => m !== args[3]); return ok(); }
    if (args[1] === 'install') { if (!state.plugins.includes(args[2])) state.plugins.push(args[2]); return ok(); }
    if (args[1] === 'uninstall') { state.plugins = state.plugins.filter(p => p !== args[2]); return ok(); }
    return ok();
  };
  return { state, cli: createClaudeCli({ spawn }) };
}

describe('Claude Code plugin sync (ADR-028)', () => {
  test('a first install adds the package marketplace and installs the selected packs, core first', () => {
    const { state, cli } = fakeClaude();
    const result = syncClaudePlugins(cli, ['ui', 'essential'], PACKS, '/pkg');
    assert.ok(result.ok);
    assert.ok(state.calls.includes('plugin marketplace add /pkg'));
    assert.deepStrictEqual(result.installed, [pluginIdForPack('essential'), pluginIdForPack('ui'), HOOKS_PLUGIN_ID]);
  });

  test('an existing amiga-ia marketplace is updated, not added again', () => {
    const { state, cli } = fakeClaude({ marketplaces: [MARKETPLACE_NAME] });
    syncClaudePlugins(cli, ['essential'], PACKS, '/pkg');
    assert.ok(state.calls.includes(`plugin marketplace update ${MARKETPLACE_NAME}`));
    assert.ok(!state.calls.some(call => call.startsWith('plugin marketplace add')));
  });

  test('deselected packs are uninstalled, and plugins of other marketplaces are left alone', () => {
    const { state, cli } = fakeClaude({
      marketplaces: [MARKETPLACE_NAME],
      plugins: [pluginIdForPack('essential'), pluginIdForPack('data'), 'amiga-ia-data@someone-else']
    });
    const result = syncClaudePlugins(cli, ['essential'], PACKS, '/pkg');
    assert.deepStrictEqual(result.removed, [pluginIdForPack('data')]);
    assert.ok(state.plugins.includes('amiga-ia-data@someone-else'));
  });

  test('a failed install is reported and the sync is not ok', () => {
    const { cli } = fakeClaude({ failOn: [`install ${pluginIdForPack('ui')}`] });
    const result = syncClaudePlugins(cli, ['essential', 'ui'], PACKS, '/pkg');
    assert.strictEqual(result.ok, false);
    assert.deepStrictEqual(result.failures.map(f => f.id), [pluginIdForPack('ui')]);
  });

  test('a marketplace that cannot be added stops the sync before any install', () => {
    const { state, cli } = fakeClaude({ failOn: ['marketplace add'] });
    const result = syncClaudePlugins(cli, ['essential'], PACKS, '/pkg');
    assert.strictEqual(result.ok, false);
    assert.ok(!state.calls.some(call => call.startsWith('plugin install')));
  });

  test('the hooks plugin is installed after core by default', () => {
    const { cli } = fakeClaude();
    const result = syncClaudePlugins(cli, ['essential'], PACKS, '/pkg');
    assert.deepStrictEqual(result.installed, [pluginIdForPack('essential'), HOOKS_PLUGIN_ID]);
  });

  test('declining hooks skips the hooks plugin and uninstalls one already present', () => {
    const { state, cli } = fakeClaude({
      marketplaces: [MARKETPLACE_NAME],
      plugins: [pluginIdForPack('essential'), HOOKS_PLUGIN_ID]
    });
    const result = syncClaudePlugins(cli, ['essential'], PACKS, '/pkg', { withHooks: false });
    assert.ok(result.ok);
    assert.deepStrictEqual(result.installed, [pluginIdForPack('essential')]);
    assert.deepStrictEqual(result.removed, [HOOKS_PLUGIN_ID]);
    assert.ok(!state.plugins.includes(HOOKS_PLUGIN_ID));
  });

  test('removal uninstalls the hooks plugin and optional packs before core and drops the marketplace', () => {
    const { state, cli } = fakeClaude({
      marketplaces: [MARKETPLACE_NAME],
      plugins: [pluginIdForPack('essential'), pluginIdForPack('cleanroom'), HOOKS_PLUGIN_ID]
    });
    const result = removeClaudePlugins(cli, PACKS);
    assert.ok(result.ok);
    assert.deepStrictEqual(result.removed, [HOOKS_PLUGIN_ID, pluginIdForPack('cleanroom'), pluginIdForPack('essential')]);
    assert.deepStrictEqual(state.marketplaces, []);
  });

  test('on Windows a missing binary is retried through the shell with quoted arguments', () => {
    const calls = [];
    const spawn = (binary, args, options) => {
      calls.push({ args, shell: Boolean(options.shell) });
      return options.shell ? { status: 0, stdout: '', stderr: '' } : { error: Object.assign(new Error('nope'), { code: 'ENOENT' }) };
    };
    const cli = createClaudeCli({ spawn, platform: 'win32' });
    assert.ok(cli.run(['plugin', 'marketplace', 'add', 'C:/Program Files/pkg']).ok);
    assert.deepStrictEqual(calls[1], { args: ['plugin', 'marketplace', 'add', '"C:/Program Files/pkg"'], shell: true });
  });
});
