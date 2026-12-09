const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { loadReceipt, saveReceipt } = require('./receipts');

// Fallback removal list for receipts that predate per-install mod tracking. It keeps retired mods
// (close-checklist, context-guard) so uninstall still clears copies an older install left behind.
const DEFAULT_CLAUDE_MODS = [
  'child-sessions',
  'cleanroom-guard',
  'close-checklist',
  'context-guard',
  'hooks-viewer',
  'orchestrate-plan',
  'quota-pace',
  'session-share',
  'undelegated-reads'
];

function readModsVersion(sourceDir) {
  try {
    const pkgPath = path.join(sourceDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    }
  } catch (e) {}
  return '1.0.0';
}

function normalizeFsPath(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function writeJsonAtomic(targetPath, data) {
  const realTarget = fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : targetPath;
  const tmpPath = path.join(path.dirname(realTarget), `.${path.basename(realTarget)}.amiga-tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, realTarget);
}

function ensureSettingsBackup(settingsPath) {
  const backupPath = `${settingsPath}.amiga-backup`;
  if (fs.existsSync(settingsPath) && !fs.existsSync(backupPath)) {
    fs.copyFileSync(settingsPath, backupPath);
  }
}

function syncClaudePluginDirs(claudeDir, targetModsDir, modNames, action = 'add') {
  const settingsPath = path.join(claudeDir, 'settings.json');
  let settings = {};

  if (fs.existsSync(settingsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { updated: false, reason: 'invalid-json' };
      }
      settings = parsed;
    } catch (e) {
      return { updated: false, reason: 'invalid-json' };
    }
  } else if (action === 'remove') {
    return { updated: false };
  }

  const hasValidEnv = settings.env && typeof settings.env === 'object' && !Array.isArray(settings.env);
  const rawDirs = hasValidEnv && typeof settings.env.CLAUDE_CODE_PLUGIN_DIRS === 'string'
    ? settings.env.CLAUDE_CODE_PLUGIN_DIRS
    : '';
  const existingDirs = rawDirs
    .split(path.delimiter)
    .map(s => s.trim())
    .filter(Boolean);

  if (action === 'add') {
    const existingBasenames = new Set(existingDirs.map(d => {
      const base = path.basename(d);
      return process.platform === 'win32' ? base.toLowerCase() : base;
    }));
    const nextDirs = [...existingDirs];
    let changed = false;

    for (const modName of modNames) {
      const key = process.platform === 'win32' ? modName.toLowerCase() : modName;
      if (!existingBasenames.has(key)) {
        nextDirs.push(path.join(targetModsDir, modName));
        existingBasenames.add(key);
        changed = true;
      }
    }

    if (!changed) {
      return { updated: false };
    }

    settings.env = hasValidEnv ? settings.env : {};
    settings.env.CLAUDE_CODE_PLUGIN_DIRS = nextDirs.join(path.delimiter);
    ensureSettingsBackup(settingsPath);
    writeJsonAtomic(settingsPath, settings);
    return { updated: true, pluginDirs: nextDirs };
  }

  if (!hasValidEnv || typeof settings.env.CLAUDE_CODE_PLUGIN_DIRS !== 'string') {
    return { updated: false };
  }

  const resolvedBase = normalizeFsPath(targetModsDir);
  const managedTargets = new Set(modNames.map(m => normalizeFsPath(path.join(targetModsDir, m))));
  const remaining = existingDirs.filter(entry => {
    const resolved = normalizeFsPath(entry);
    if (managedTargets.has(resolved)) return false;
    if (resolved.startsWith(resolvedBase + path.sep)) return false;
    return true;
  });

  if (remaining.length === existingDirs.length) {
    return { updated: false };
  }

  if (remaining.length === 0) {
    delete settings.env.CLAUDE_CODE_PLUGIN_DIRS;
    if (Object.keys(settings.env).length === 0) {
      delete settings.env;
    }
  } else {
    settings.env.CLAUDE_CODE_PLUGIN_DIRS = remaining.join(path.delimiter);
  }

  ensureSettingsBackup(settingsPath);
  writeJsonAtomic(settingsPath, settings);
  return { updated: true, pluginDirs: remaining };
}

function resolveClaudeModsSource(options = {}) {
  if (options.sourceDir && fs.existsSync(options.sourceDir)) {
    return options.sourceDir;
  }

  // Check sibling local repositories for developer speed and offline testing
  const candidates = [
    path.resolve(process.cwd(), '../ami-claude-mods'),
    path.resolve(process.cwd(), '../my-claude-mods'),
    path.resolve(__dirname, '../../../../ami-claude-mods'),
    path.resolve(__dirname, '../../../../my-claude-mods')
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.existsSync(path.join(candidate, 'mods'))) {
      return candidate;
    }
  }

  return null;
}

function installClaudeMods(claudeDir, options = {}) {
  const targetModsDir = path.join(claudeDir, 'mods');
  if (!fs.existsSync(targetModsDir)) {
    fs.mkdirSync(targetModsDir, { recursive: true });
  }

  let sourceDir = resolveClaudeModsSource(options);
  let tempCloneDir = null;

  if (!sourceDir) {
    tempCloneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ami-claude-mods-'));
    const repoUrl = options.repoUrl || 'https://github.com/AnaCataVC/ami-claude-mods.git';
    const cloneResult = spawnSync('git', ['clone', '--depth', '1', repoUrl, tempCloneDir], {
      stdio: 'pipe',
      encoding: 'utf8'
    });
    if (cloneResult.status !== 0) {
      if (tempCloneDir && fs.existsSync(tempCloneDir)) {
        fs.rmSync(tempCloneDir, { recursive: true, force: true });
      }
      throw new Error(`Failed to clone ami-claude-mods from ${repoUrl}: ${cloneResult.stderr || cloneResult.stdout}`);
    }
    sourceDir = tempCloneDir;
  }

  const modsSourceDir = path.join(sourceDir, 'mods');
  if (!fs.existsSync(modsSourceDir)) {
    if (tempCloneDir && fs.existsSync(tempCloneDir)) {
      fs.rmSync(tempCloneDir, { recursive: true, force: true });
    }
    throw new Error(`Invalid ami-claude-mods source: missing 'mods' directory at ${sourceDir}`);
  }

  const sourceVersion = options.version || readModsVersion(sourceDir);
  const installedMods = [];
  const entries = fs.readdirSync(modsSourceDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const modName = entry.name;
      const src = path.join(modsSourceDir, modName);
      const dest = path.join(targetModsDir, modName);
      if (fs.existsSync(dest)) {
        fs.rmSync(dest, { recursive: true, force: true });
      }
      fs.cpSync(src, dest, { recursive: true, force: true });
      installedMods.push(modName);
    }
  }

  if (tempCloneDir && fs.existsSync(tempCloneDir)) {
    try {
      fs.rmSync(tempCloneDir, { recursive: true, force: true });
    } catch (e) {}
  }

  const pluginSync = syncClaudePluginDirs(claudeDir, targetModsDir, installedMods, 'add');

  // Update receipt
  const receipt = loadReceipt(claudeDir) || {};
  const currentExts = receipt.installedExtensions || {};
  currentExts['claude-mods'] = {
    version: sourceVersion,
    installedAt: new Date().toISOString(),
    mods: installedMods
  };

  saveReceipt(claudeDir, {
    ...receipt,
    installedExtensions: currentExts
  });

  return {
    success: true,
    version: sourceVersion,
    installedMods,
    targetDir: targetModsDir,
    settingsUpdated: pluginSync.updated,
    settingsReason: pluginSync.reason
  };
}

function removeClaudeMods(claudeDir) {
  const targetModsDir = path.join(claudeDir, 'mods');
  const receipt = loadReceipt(claudeDir);
  const extInfo = receipt?.installedExtensions?.['claude-mods'];

  const modsToRemove = extInfo?.mods || DEFAULT_CLAUDE_MODS;

  let removedCount = 0;
  if (fs.existsSync(targetModsDir)) {
    for (const mod of modsToRemove) {
      const modPath = path.join(targetModsDir, mod);
      if (fs.existsSync(modPath)) {
        fs.rmSync(modPath, { recursive: true, force: true });
        removedCount++;
      }
    }
  }

  const pluginSync = syncClaudePluginDirs(claudeDir, targetModsDir, modsToRemove, 'remove');

  if (receipt && receipt.installedExtensions && receipt.installedExtensions['claude-mods']) {
    delete receipt.installedExtensions['claude-mods'];
    saveReceipt(claudeDir, receipt);
  }

  return {
    success: true,
    removedCount,
    settingsUpdated: pluginSync.updated
  };
}

module.exports = {
  DEFAULT_CLAUDE_MODS,
  resolveClaudeModsSource,
  syncClaudePluginDirs,
  installClaudeMods,
  removeClaudeMods
};
