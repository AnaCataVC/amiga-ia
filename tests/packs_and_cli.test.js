const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { loadRegistry, resolvePackOrExtension, getAllPackCapabilities, normalizeAssistant, normalizePackList, getMissingPackUses, migratePackSelection } = require('../src/core/registry');
const { loadReceipt, saveReceipt, updatePackReceipt } = require('../src/core/receipts');
const { installClaudeMods, removeClaudeMods } = require('../src/core/extensions');
const { filterSkillsByPacks, filterAgentsByPacks, cleanUnselectedPackFiles } = require('../src/core/installer');
const { ASSISTANT_PROMPT_OPTIONS, DEFAULT_ASSISTANT_CHOICES, getPackPromptOptions, parseInstallArgs } = require('../bin/setup');

describe('Amiga IA Ecosystem Registry & Pack Resolution Tests', () => {

  test('loadRegistry loads valid packs and extensions', () => {
    const reg = loadRegistry();
    assert.ok(reg.packs);
    assert.ok(reg.packs.essential);
    assert.ok(reg.packs.data);
    assert.ok(reg.packs.ui);
    assert.ok(reg.extensions['claude-mods']);
  });

  test('resolvePackOrExtension resolves aliases cleanly', () => {
    const resData = resolvePackOrExtension('data');
    assert.strictEqual(resData.type, 'pack');
    assert.strictEqual(resData.id, 'data');

    const resAmiData = resolvePackOrExtension('ami-data');
    assert.strictEqual(resAmiData.type, 'pack');
    assert.strictEqual(resAmiData.id, 'data');

    const resClaudeMods = resolvePackOrExtension('claude-mods');
    assert.strictEqual(resClaudeMods.type, 'extension');
    assert.strictEqual(resClaudeMods.id, 'claude-mods');

    const resAmiClaudeMods = resolvePackOrExtension('ami-claude-mods');
    assert.strictEqual(resAmiClaudeMods.type, 'extension');
    assert.strictEqual(resAmiClaudeMods.id, 'claude-mods');

    const resUnknown = resolvePackOrExtension('nonexistent-pack');
    assert.strictEqual(resUnknown, null);
  });

  test('getAllPackCapabilities aggregates capabilities without duplicates', () => {
    const caps = getAllPackCapabilities(['essential', 'data']);
    assert.ok(caps.agents.includes('ami-tech-lead'));
    assert.ok(caps.agents.includes('ami-data-scientist'));
    assert.ok(caps.skills.includes('ami-plan-feature'));
    assert.ok(caps.skills.includes('ami-optimize-sql'));
    assert.ok(!caps.agents.includes('ami-ui-builder'));
  });

});

describe('Amiga IA Receipt Lifecycle Tests', () => {

  test('saveReceipt and loadReceipt persist and read installed pack receipts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-receipt-test-'));
    const saved = saveReceipt(tmpDir, {
      name: '@anacatavc/amiga-ia',
      version: '5.12.0',
      installedPacks: ['essential', 'data'],
      files: ['skills/ami-plan-feature', 'agents/ami-tech-lead.md']
    });

    assert.strictEqual(saved.version, '5.12.0');
    assert.deepStrictEqual(saved.installedPacks, ['essential', 'data']);

    const loaded = loadReceipt(tmpDir);
    assert.ok(loaded);
    assert.strictEqual(loaded.version, '5.12.0');
    assert.deepStrictEqual(loaded.installedPacks, ['essential', 'data']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('updatePackReceipt adds and removes pack IDs and updates file tracking', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-receipt-test-'));
    saveReceipt(tmpDir, {
      name: '@anacatavc/amiga-ia',
      version: '5.12.0',
      installedPacks: ['essential']
    });

    updatePackReceipt(tmpDir, 'data', 'add', ['agents/ami-data-scientist.md', 'skills/ami-optimize-sql']);
    let current = loadReceipt(tmpDir);
    assert.ok(current.installedPacks.includes('essential'));
    assert.ok(current.installedPacks.includes('data'));
    assert.ok(current.files.includes('agents/ami-data-scientist.md'));

    updatePackReceipt(tmpDir, 'data', 'remove', ['agents/ami-data-scientist.md', 'skills/ami-optimize-sql']);
    current = loadReceipt(tmpDir);
    assert.ok(current.installedPacks.includes('essential'));
    assert.ok(!current.installedPacks.includes('data'));
    assert.ok(!current.files.includes('agents/ami-data-scientist.md'));

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA Claude Mods Runtime Extension Tests', () => {

  test('installClaudeMods installs mods into target directory, reads version, and syncs settings.json', () => {
    const tmpClaudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-claude-ext-test-'));
    
    // Create mock source repository with mods and package.json
    const tmpSourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ami-claude-mods-src-'));
    fs.writeFileSync(path.join(tmpSourceDir, 'package.json'), JSON.stringify({ name: 'ami-claude-mods', version: '0.9.4' }));
    const sourceModsDir = path.join(tmpSourceDir, 'mods');
    fs.mkdirSync(path.join(sourceModsDir, 'hooks-viewer'), { recursive: true });
    fs.writeFileSync(path.join(sourceModsDir, 'hooks-viewer', 'package.json'), JSON.stringify({ name: 'hooks-viewer' }));
    fs.mkdirSync(path.join(sourceModsDir, 'cleanroom-guard'), { recursive: true });
    fs.writeFileSync(path.join(sourceModsDir, 'cleanroom-guard', 'package.json'), JSON.stringify({ name: 'cleanroom-guard' }));

    // Seed stale file in destination mod to verify clean replacement
    const staleModDir = path.join(tmpClaudeDir, 'mods', 'hooks-viewer');
    fs.mkdirSync(staleModDir, { recursive: true });
    fs.writeFileSync(path.join(staleModDir, 'obsolete.txt'), 'stale');

    // Seed existing settings.json with unrelated env var
    const settingsPath = path.join(tmpClaudeDir, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({ env: { CLAUDE_MODS_LANG: 'es' } }, null, 2));

    const res = installClaudeMods(tmpClaudeDir, { sourceDir: tmpSourceDir });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.version, '0.9.4');
    assert.strictEqual(res.settingsUpdated, true);
    assert.ok(res.installedMods.includes('hooks-viewer'));
    assert.ok(res.installedMods.includes('cleanroom-guard'));

    // Check physical presence and stale cleanup in destination
    assert.ok(fs.existsSync(path.join(tmpClaudeDir, 'mods', 'hooks-viewer', 'package.json')));
    assert.ok(!fs.existsSync(path.join(tmpClaudeDir, 'mods', 'hooks-viewer', 'obsolete.txt')));
    assert.ok(fs.existsSync(path.join(tmpClaudeDir, 'mods', 'cleanroom-guard', 'package.json')));

    // Check settings.json backup and CLAUDE_CODE_PLUGIN_DIRS
    const backupSettings = JSON.parse(fs.readFileSync(path.join(tmpClaudeDir, 'settings.json.amiga-backup'), 'utf8'));
    assert.strictEqual(backupSettings.env.CLAUDE_CODE_PLUGIN_DIRS, undefined);
    const settingsAfterInstall = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.strictEqual(settingsAfterInstall.env.CLAUDE_MODS_LANG, 'es');
    const pluginDirs = settingsAfterInstall.env.CLAUDE_CODE_PLUGIN_DIRS.split(path.delimiter);
    assert.ok(pluginDirs.includes(path.join(tmpClaudeDir, 'mods', 'hooks-viewer')));
    assert.ok(pluginDirs.includes(path.join(tmpClaudeDir, 'mods', 'cleanroom-guard')));

    // Check receipt
    const receipt = loadReceipt(tmpClaudeDir);
    assert.ok(receipt.installedExtensions['claude-mods']);
    assert.strictEqual(receipt.installedExtensions['claude-mods'].version, '0.9.4');
    assert.deepStrictEqual(receipt.installedExtensions['claude-mods'].mods.sort(), ['cleanroom-guard', 'hooks-viewer']);

    // Test removal
    const removeRes = removeClaudeMods(tmpClaudeDir);
    assert.strictEqual(removeRes.success, true);
    assert.strictEqual(removeRes.settingsUpdated, true);
    assert.ok(!fs.existsSync(path.join(tmpClaudeDir, 'mods', 'hooks-viewer')));
    assert.ok(!fs.existsSync(path.join(tmpClaudeDir, 'mods', 'cleanroom-guard')));

    const settingsAfterRemove = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.strictEqual(settingsAfterRemove.env.CLAUDE_MODS_LANG, 'es');
    assert.strictEqual(settingsAfterRemove.env.CLAUDE_CODE_PLUGIN_DIRS, undefined);

    const updatedReceipt = loadReceipt(tmpClaudeDir);
    assert.strictEqual(updatedReceipt.installedExtensions['claude-mods'], undefined);

    fs.rmSync(tmpClaudeDir, { recursive: true, force: true });
    fs.rmSync(tmpSourceDir, { recursive: true, force: true });
  });

  test('installClaudeMods and removeClaudeMods preserve developer CLAUDE_CODE_PLUGIN_DIRS pointing to custom repo', () => {
    const tmpClaudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-claude-dev-ext-test-'));
    const tmpSourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ami-claude-mods-dev-src-'));
    const sourceModsDir = path.join(tmpSourceDir, 'mods');
    fs.mkdirSync(path.join(sourceModsDir, 'hooks-viewer'), { recursive: true });
    fs.writeFileSync(path.join(sourceModsDir, 'hooks-viewer', 'package.json'), JSON.stringify({ name: 'hooks-viewer' }));
    fs.mkdirSync(path.join(sourceModsDir, 'quota-pace'), { recursive: true });
    fs.writeFileSync(path.join(sourceModsDir, 'quota-pace', 'package.json'), JSON.stringify({ name: 'quota-pace' }));

    const devHooksViewer = path.join(tmpSourceDir, 'mods', 'hooks-viewer');
    const settingsPath = path.join(tmpClaudeDir, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({
      env: { CLAUDE_CODE_PLUGIN_DIRS: devHooksViewer }
    }, null, 2));

    installClaudeMods(tmpClaudeDir, { sourceDir: tmpSourceDir });
    const afterInstall = JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.CLAUDE_CODE_PLUGIN_DIRS.split(path.delimiter);
    assert.ok(afterInstall.includes(devHooksViewer), 'should preserve dev repo path');
    assert.ok(!afterInstall.includes(path.join(tmpClaudeDir, 'mods', 'hooks-viewer')), 'should not duplicate hooks-viewer');
    assert.ok(afterInstall.includes(path.join(tmpClaudeDir, 'mods', 'quota-pace')), 'should add missing mod');

    removeClaudeMods(tmpClaudeDir);
    const afterRemove = JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.CLAUDE_CODE_PLUGIN_DIRS.split(path.delimiter);
    assert.deepStrictEqual(afterRemove, [devHooksViewer]);

    fs.rmSync(tmpClaudeDir, { recursive: true, force: true });
    fs.rmSync(tmpSourceDir, { recursive: true, force: true });
  });

});

describe('Amiga IA CLI Argument Parsing Tests', () => {

  test('parseInstallArgs parses --packs and -p with comma-separated values', () => {
    const res1 = parseInstallArgs(['--packs', 'essential,data']);
    assert.deepStrictEqual(res1.packs, ['essential', 'data']);

    const res2 = parseInstallArgs(['-p', 'ui,data']);
    assert.deepStrictEqual(res2.packs, ['ui', 'data']);

    const res3 = parseInstallArgs(['--packs=essential,ui']);
    assert.deepStrictEqual(res3.packs, ['essential', 'ui']);

    const res4 = parseInstallArgs(['-p=data']);
    assert.deepStrictEqual(res4.packs, ['data']);
  });

  test('parseInstallArgs splits lists on spaces, as the npm PowerShell shim passes an unquoted a,b,c', () => {
    assert.deepStrictEqual(parseInstallArgs(['--packs', 'essential data cleanroom']).packs, ['essential', 'data', 'cleanroom']);
    assert.deepStrictEqual(parseInstallArgs(['--packs=essential data']).packs, ['essential', 'data']);
    assert.deepStrictEqual(parseInstallArgs(['--packs', 'claude=essential ui']).packsByAssistant.claude, ['essential', 'ui']);
    assert.deepStrictEqual(parseInstallArgs(['--assistants', 'claude codex']).assistants, ['claude', 'codex']);
  });

  test('parseInstallArgs reports pack ids the registry does not know', () => {
    assert.deepStrictEqual(parseInstallArgs(['--packs', 'essential,dta', '--packs', 'claude=uii']).unknownPacks, ['dta', 'uii']);
    assert.deepStrictEqual(parseInstallArgs(['--packs', 'essential,data']).unknownPacks, []);
  });

  test('parseInstallArgs handles --all and --essential-only convenience flags', () => {
    const allPackIds = Object.keys(loadRegistry().packs);
    const resAll = parseInstallArgs(['--all']);
    assert.deepStrictEqual(resAll.packs, allPackIds);
    assert.strictEqual(resAll.installAll, true);

    assert.deepStrictEqual(getPackPromptOptions().map(o => o.value), allPackIds);

    const resEss = parseInstallArgs(['--essential-only']);
    assert.deepStrictEqual(resEss.packs, ['essential']);
    assert.strictEqual(resEss.essentialOnly, true);
  });

  test('parseInstallArgs handles assistant selectors and claude-mods toggles', () => {
    const resAss = parseInstallArgs(['--assistants', 'claude,codex', '--claude-mods']);
    assert.deepStrictEqual(resAss.assistants, ['claude', 'codex']);
    assert.strictEqual(resAss.claudeMods, true);

    const resAssShort = parseInstallArgs(['-a=antigravity', '--no-claude-mods']);
    assert.deepStrictEqual(resAssShort.assistants, ['antigravity']);
    assert.strictEqual(resAssShort.claudeMods, false);
  });

  test('parseInstallArgs reads --no-hooks and leaves hooks undecided without it', () => {
    assert.strictEqual(parseInstallArgs(['--no-hooks']).noHooks, true);
    const plain = parseInstallArgs(['-y']);
    assert.strictEqual(plain.noHooks, false);
    assert.strictEqual(plain.withHooks, false);
  });

  test('setup wizard lists Antigravity first, then Claude Code, then Codex (experimental) with only Antigravity selected by default', () => {
    assert.deepStrictEqual(ASSISTANT_PROMPT_OPTIONS, [
      { label: 'Antigravity (Gemini)', value: 'antigravity' },
      { label: 'Claude Code', value: 'claude' },
      { label: 'Codex (experimental)', value: 'codex' }
    ]);
    assert.deepStrictEqual(DEFAULT_ASSISTANT_CHOICES, ['antigravity']);
  });

});

describe('Amiga IA Domain Pack Selective Installation & Pruning Tests', () => {

  test('cleanUnselectedPackFiles cleanly prunes deselected packs while preserving essential and user files', () => {
    const tmpDestDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-clean-packs-test-'));

    // Create mock skills in destination
    fs.mkdirSync(path.join(tmpDestDir, 'ami-plan-feature'), { recursive: true });
    fs.mkdirSync(path.join(tmpDestDir, 'ami-optimize-sql'), { recursive: true });
    fs.mkdirSync(path.join(tmpDestDir, 'ami-design-ux'), { recursive: true });
    fs.mkdirSync(path.join(tmpDestDir, 'my-custom-skill'), { recursive: true });

    // Allowed skills: only essential pack skills (which contains ami-plan-feature, but NOT ami-optimize-sql or ami-design-ux)
    const essentialCaps = getAllPackCapabilities(['essential']);
    const deleted = cleanUnselectedPackFiles(tmpDestDir, essentialCaps.skills);

    assert.ok(deleted.includes('ami-optimize-sql'));
    assert.ok(deleted.includes('ami-design-ux'));
    assert.ok(!deleted.includes('ami-plan-feature'));
    assert.ok(!deleted.includes('my-custom-skill'));

    // Verify physical file system state
    assert.ok(fs.existsSync(path.join(tmpDestDir, 'ami-plan-feature')), 'essential skill must remain');
    assert.ok(fs.existsSync(path.join(tmpDestDir, 'my-custom-skill')), 'user custom skill must NEVER be deleted');
    assert.ok(!fs.existsSync(path.join(tmpDestDir, 'ami-optimize-sql')), 'deselected data skill must be pruned');
    assert.ok(!fs.existsSync(path.join(tmpDestDir, 'ami-design-ux')), 'deselected ui skill must be pruned');

    fs.rmSync(tmpDestDir, { recursive: true, force: true });
  });

  test('cleanUnselectedPackFiles cleanly prunes agent files (.md and .toml) while preserving user custom agents', () => {
    const tmpAgentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-clean-agents-test-'));

    fs.writeFileSync(path.join(tmpAgentsDir, 'ami-tech-lead.md'), '# Tech Lead');
    fs.writeFileSync(path.join(tmpAgentsDir, 'ami-data-scientist.md'), '# Data Scientist');
    fs.writeFileSync(path.join(tmpAgentsDir, 'my-own-agent.md'), '# User Agent');

    const essentialCaps = getAllPackCapabilities(['essential']);
    const deleted = cleanUnselectedPackFiles(tmpAgentsDir, essentialCaps.agents.map(a => `${a}.md`));

    assert.ok(deleted.includes('ami-data-scientist.md'));
    assert.ok(!deleted.includes('ami-tech-lead.md'));
    assert.ok(!deleted.includes('my-own-agent.md'));

    assert.ok(fs.existsSync(path.join(tmpAgentsDir, 'ami-tech-lead.md')));
    assert.ok(fs.existsSync(path.join(tmpAgentsDir, 'my-own-agent.md')));
    assert.ok(!fs.existsSync(path.join(tmpAgentsDir, 'ami-data-scientist.md')));

    fs.rmSync(tmpAgentsDir, { recursive: true, force: true });
  });

  test('parseInstallArgs scopes --packs to one assistant with claude=... and normalizes aliases', () => {
    const res = parseInstallArgs(['--packs', 'claude=essential,ui', '--packs', 'agy:data', '-p', 'ui']);
    assert.deepStrictEqual(res.packsByAssistant.claude, ['essential', 'ui']);
    assert.deepStrictEqual(res.packsByAssistant.antigravity, ['data']);
    assert.deepStrictEqual(res.packs, ['ui']);
    assert.strictEqual(res.packsByAssistant.codex, undefined);
  });

  test('normalizePackList drops unknown packs, de-duplicates, and puts essential first', () => {
    assert.deepStrictEqual(normalizePackList(['ui', 'bogus', 'UI', 'data']), ['essential', 'ui', 'data']);
    assert.deepStrictEqual(normalizePackList([]), ['essential']);
    assert.strictEqual(normalizeAssistant('Gemini'), 'antigravity');
    assert.strictEqual(normalizeAssistant('vim'), null);
  });

  test('getMissingPackUses reports optional packs a selection delegates to but lacks', () => {
    const reg = loadRegistry();
    assert.deepStrictEqual(
      getMissingPackUses(['essential']),
      reg.packs.essential.uses.map(missing => ({ pack: 'essential', missing }))
    );
    assert.deepStrictEqual(getMissingPackUses(Object.keys(reg.packs)), []);
  });

  test('migratePackSelection keeps packs carved out of a selected pack for receipts that predate the split', () => {
    const reg = loadRegistry();
    const carved = Object.values(reg.packs).filter(p => p.splitFrom === 'essential').map(p => p.id);
    assert.ok(carved.length > 0);
    // Receipt written before the split: no knownPacks record, so carved packs stay selected.
    const legacy = migratePackSelection(['essential', 'data'], undefined);
    for (const id of carved) assert.ok(legacy.includes(id), `${id} should be kept for a legacy receipt`);
    // Receipt that already knew the carved packs: a deselection sticks.
    assert.deepStrictEqual(migratePackSelection(['essential', 'data'], Object.keys(reg.packs)), ['essential', 'data']);
    // add/remove rewrite the receipt; it must record knownPacks so a removed split pack stays removed.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-known-'));
    try {
      saveReceipt(dir, { installedPacks: ['essential', ...carved] });
      const afterRemove = updatePackReceipt(dir, carved[0], 'remove');
      assert.deepStrictEqual(afterRemove.knownPacks, Object.keys(reg.packs));
      assert.ok(!migratePackSelection(afterRemove.installedPacks, afterRemove.knownPacks).includes(carved[0]));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    // The parent pack was not selected: nothing is carved in.
    assert.deepStrictEqual(migratePackSelection(['data'], undefined), ['essential', 'data']);
  });

  // Every prompt that names a component of another optional pack must be declared in its pack's
  // `uses`, so the installer can warn when that pack is left out for an assistant.
  test('pack `uses` covers every cross-pack ami-* reference in the prompts', () => {
    const reg = loadRegistry();
    const root = path.resolve(__dirname, '..');
    const owner = new Map();
    for (const [id, pack] of Object.entries(reg.packs)) {
      for (const name of [...(pack.skills || []), ...(pack.agents || [])]) owner.set(name, id);
    }
    const promptPath = name => {
      const skill = path.join(root, 'skills', name, 'SKILL.md');
      return fs.existsSync(skill) ? skill : path.join(root, 'agents', `${name}.md`);
    };
    const gaps = [];
    for (const [id, pack] of Object.entries(reg.packs)) {
      const uses = new Set(pack.uses || []);
      for (const name of [...(pack.skills || []), ...(pack.agents || [])]) {
        const text = fs.readFileSync(promptPath(name), 'utf8');
        for (const ref of new Set(text.match(/ami-[a-z0-9-]+/g) || [])) {
          const target = owner.get(ref);
          if (target && target !== id && target !== 'essential' && !uses.has(target)) {
            gaps.push(`${name} (${id}) -> ${ref} (${target})`);
          }
        }
      }
    }
    assert.deepStrictEqual(gaps, []);
  });

});
