#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { select, confirm, multiselect, isCancel } = require('@clack/prompts');
const pc = require('picocolors');

const homeDir = os.homedir();
const claudeDir = path.join(homeDir, '.claude');
const geminiDir = path.join(homeDir, '.gemini', 'config');
const codexDir = path.join(homeDir, '.codex');
const codexUserSkillsDir = path.join(homeDir, '.agents', 'skills');

const sourceSkillsDir = path.join(__dirname, '../skills');
const sourceAgentsDir = path.join(__dirname, '../agents');
const sourceCodexSkillsDir = path.join(__dirname, '../codex/skills');
const sourceCodexAgentsDir = path.join(__dirname, '../codex/agents');
const sourceRulesDir = path.join(__dirname, '../rules');
const sourceSettingsPath = path.join(__dirname, '../hooks.json');
const { translateFrontmatter, hasWriteCapabilities, hasAgentCapabilities } = require('../adapters/capability_translator');
const { loadRegistry, resolvePackOrExtension, getAllPackCapabilities, normalizeAssistant, normalizePackList, getDefaultPacks, getMissingPackUses, migratePackSelection } = require('../src/core/registry');
const { loadReceipt, saveReceipt, updatePackReceipt } = require('../src/core/receipts');
const { installClaudeMods, removeClaudeMods } = require('../src/core/extensions');
const { filterSkillsByPacks, filterAgentsByPacks, cleanUnselectedPackFiles, getOwnedAmigaNames } = require('../src/core/installer');

function copyRecursiveSync(src, dest, targetEnv = null, options = {}) {
  if (!fs.existsSync(src)) return;
  const isDirectory = fs.statSync(src).isDirectory();
  if (isDirectory) {
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(dest, { recursive: true });
    }
    fs.readdirSync(src).forEach(function(childItemName) {
      copyRecursiveSync(path.join(src, childItemName), path.join(dest, childItemName), targetEnv, options);
    });
  } else {
    if (dest.endsWith('.md')) {
      let content = fs.readFileSync(src, 'utf8');
      const normalizedSrc = src.replace(/\\/g, '/');
      const normalizedDest = dest.replace(/\\/g, '/');
      const kind = options.kind || (/(?:^|\/)agents\/[^/]+\.md$/.test(normalizedDest) || /(?:^|\/)agents\/[^/]+\.md$/.test(normalizedSrc) ? 'agent' : 'skill');
      if (targetEnv === 'claude') {
        content = content.replace(/\.gemini\/agents\//g, '.claude/agents/');
        content = translateFrontmatter(content, 'claude', { kind });
        if (options.claudeSkillsDir) {
          content = resolveInstalledSkillReferences(content, options.claudeSkillsDir);
        }
      } else if (targetEnv === 'antigravity' || targetEnv === 'gemini') {
        content = translateFrontmatter(content, 'antigravity', { kind });
      } else if (targetEnv === 'codex') {
        if (!options.codexUserSkillsDir) {
          throw new Error('Codex skills directory is required to install skills.');
        }
        content = content.replace(/__AMIGA_CODEX_SKILLS_DIR__/g, () => options.codexUserSkillsDir);
      }
      fs.writeFileSync(dest, content);
    } else if (targetEnv === 'codex' && dest.endsWith('.toml')) {
      if (!options.codexUserSkillsDir) {
        throw new Error('Codex skills directory is required to install agent profiles.');
      }
      const escapedSkillsDir = JSON.stringify(options.codexUserSkillsDir).slice(1, -1);
      const content = fs.readFileSync(src, 'utf8').replace(/__AMIGA_CODEX_SKILLS_DIR__/g, () => escapedSkillsDir);
      fs.writeFileSync(dest, content);
    } else {
      fs.copyFileSync(src, dest);
    }
  }
}

// Source prompts reference sibling skills by repo-relative path (`skills/ami-x/SKILL.md`), which
// does not exist from the user's working directory once installed. Point them at the installed copy,
// mirroring what the Codex build does with its own skills directory.
function resolveInstalledSkillReferences(content, skillsDir) {
  const base = skillsDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return content.replace(
    /(^|[^\w.\/~-])(?:~\/\.agents\/skills\/|skills\/)(ami-[a-z0-9-]+)\/SKILL\.md/g,
    (_, lead, skillName) => `${lead}${base}/${skillName}/SKILL.md`
  );
}

function cleanOrphanedFiles(src, dest, isRoot = true, ownedNames = null) {
  if (!fs.existsSync(dest)) return;
  if (fs.statSync(dest).isDirectory()) {
    fs.readdirSync(dest).forEach(function(childItemName) {
      const srcPath = path.join(src, childItemName);
      const destPath = path.join(dest, childItemName);
      if (!fs.existsSync(srcPath)) {
        if (isRoot && !childItemName.startsWith('ami-')) {
          return; // Skip deleting user's personal skills or agents
        }
        if (isRoot && ownedNames && !ownedNames.has(childItemName.replace(/\.(md|toml)$/, ''))) {
          return; // An ami- name Amiga never shipped is the user's own
        }
        if (fs.statSync(destPath).isDirectory()) {
          fs.rmSync(destPath, { recursive: true, force: true });
        } else {
          fs.unlinkSync(destPath);
        }
      } else {
        cleanOrphanedFiles(srcPath, destPath, false);
      }
    });
  }
}

function deleteMatchingFiles(src, dest, isRoot = true) {
  if (!fs.existsSync(src) || !fs.existsSync(dest)) return;
  const isDirectory = fs.statSync(src).isDirectory();
  if (isDirectory) {
    fs.readdirSync(src).forEach(function(childItemName) {
      deleteMatchingFiles(path.join(src, childItemName), path.join(dest, childItemName), false);
    });
    if (fs.existsSync(dest) && fs.readdirSync(dest).length === 0) {
      fs.rmSync(dest, { recursive: true, force: true });
    }
  } else {
    fs.unlinkSync(dest);
  }
}

// Substrings that identify a hook entry written by any Amiga IA version. They are matched against a
// single entry's command and args, never the whole matcher group, so a user hook that merely shares a
// group or mentions a common word (TODO, a tool-args variable) is never removed.
const AMIGA_HOOK_SIGNATURES = [
  // Script files installed by the current and previous installers.
  'ami-pre-tool-use.js',
  'ami-post-tool-use.js',
  'ami-codex-pre-tool-use.js',
  'ami-codex-post-tool-use.js',
  'ami-session-start.js',
  'ami-hooks.ps1',
  'ami-hooks.sh',
  // Inline commands written by legacy installers.
  'commit-assistant',
  'push-assistant',
  'ami-pr-publisher',
  'Run pr-publisher agent first',
  'ami-pr-conflict-detector',
  'ami-ship-change',
  'ami-change-validator',
  'ami-pr-reviewer',
  'ami-detect-pr-conflicts',
  'docs/coding-sessions',
  'Detected debug statements or TODOs'
];

const CLAUDE_COMMAND_MATCHER = 'Bash|PowerShell';
const CLAUDE_EDIT_MATCHER = 'Edit|MultiEdit|Write|NotebookEdit';

function isAmigaHookEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const parts = [entry.command, ...(Array.isArray(entry.args) ? entry.args : [])];
  const text = parts.filter(part => typeof part === 'string').join(' ').replace(/\\/g, '/');
  return AMIGA_HOOK_SIGNATURES.some(sig => text.includes(sig));
}

// Removes Amiga entries in place and drops matcher groups left empty. Returns how many entries went.
function stripAmigaHooks(hooksByEvent) {
  let removed = 0;
  for (const event of Object.keys(hooksByEvent)) {
    if (!Array.isArray(hooksByEvent[event])) continue;
    hooksByEvent[event] = hooksByEvent[event].filter(group => {
      if (!group) return true;
      // The first installers wrote flat entries (matcher and command side by side, no hooks array).
      if (!Array.isArray(group.hooks)) {
        if (!isAmigaHookEntry(group)) return true;
        removed++;
        return false;
      }
      const kept = group.hooks.filter(entry => !isAmigaHookEntry(entry));
      removed += group.hooks.length - kept.length;
      if (kept.length === group.hooks.length) return true;
      group.hooks = kept;
      return kept.length > 0;
    });
    if (hooksByEvent[event].length === 0) {
      delete hooksByEvent[event];
    }
  }
  return removed;
}

// settings.json holds the user's whole Claude Code configuration; a crash mid-write must not truncate it.
// Resolving symlinks first keeps a settings.json linked from a dotfiles repo linked.
function writeJsonAtomic(targetPath, data) {
  const realTarget = fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : targetPath;
  const tmpPath = path.join(path.dirname(realTarget), `.${path.basename(realTarget)}.amiga-tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
  fs.renameSync(tmpPath, realTarget);
}

function mergeSettings(targetPath, sourcePath, options = {}) {
  let targetData = {};
  if (fs.existsSync(targetPath)) {
    try {
      targetData = JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      console.error('\n❌ ERROR: Could not parse existing settings.json (invalid JSON).');
      console.error('   Aborting hooks merge to protect your custom settings.');
      console.error('   Please fix the JSON syntax in ~/.claude/settings.json manually and re-run setup.\n');
      return false;
    }
  }
  const sourceData = JSON.parse(fs.readFileSync(sourcePath, 'utf8').replace(/^\uFEFF/, ''));

  if (!targetData.hooks) targetData.hooks = {};

  const cleanedCount = stripAmigaHooks(targetData.hooks);

  for (const [event, newHooks] of Object.entries(sourceData.hooks || {})) {
    if (!targetData.hooks[event]) {
      targetData.hooks[event] = [];
    }
    for (const newHook of newHooks) {
      targetData.hooks[event].push(newHook);
    }
  }

  writeJsonAtomic(targetPath, targetData);
  if (cleanedCount > 0) {
    console.log(`🧹 Cleaned ${cleanedCount} obsolete/duplicate Amiga IA hook(s).`);
  }
  return true;
}

function removeAmigaHooks(targetPath) {
  if (!fs.existsSync(targetPath)) return false;
  try {
    const targetData = JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!targetData.hooks) return false;

    const cleanedCount = stripAmigaHooks(targetData.hooks);
    if (Object.keys(targetData.hooks).length === 0) {
      delete targetData.hooks;
    }
    writeJsonAtomic(targetPath, targetData);
    return cleanedCount > 0;
  } catch (e) {
    console.error(`Could not remove Amiga IA hooks from ${targetPath}: ${e.message}`);
    return false;
  }
}

function mergeMarkdownBlock(filePath, blockContent, blockId = 'AMIGA_IA_RULES') {
  try {
    const startTag = `<!-- ${blockId}_START:DO_NOT_EDIT -->`;
    const endTag = `<!-- ${blockId}_END -->`;
    const formattedBlock = `${startTag}\n${blockContent.trim()}\n${endTag}`;

    let originalContent = '';
    const exists = fs.existsSync(filePath);
    if (exists) {
      originalContent = fs.readFileSync(filePath, 'utf8');
      const backupPath = `${filePath}.amiga-backup`;
      if (!fs.existsSync(backupPath) && originalContent.trim().length > 0) {
        fs.writeFileSync(backupPath, originalContent);
      }
    }

    const normalizedContent = originalContent.replace(/\r\n/g, '\n');
    const regex = new RegExp(`<!--\\s*${blockId}_START:DO_NOT_EDIT\\s*-->[\\s\\S]*?<!--\\s*${blockId}_END\\s*-->`, 'g');

    let newContent = '';
    if (regex.test(normalizedContent)) {
      newContent = normalizedContent.replace(regex, () => formattedBlock);
    } else {
      newContent = normalizedContent.trim() ? `${normalizedContent.trim()}\n\n${formattedBlock}\n` : `${formattedBlock}\n`;
    }

    const targetDir = path.dirname(filePath);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const tmpPath = path.join(targetDir, `.${path.basename(filePath)}.amiga-tmp`);
    fs.writeFileSync(tmpPath, newContent.replace(/\n/g, os.EOL));
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (e) {
    console.error(`⚠️ Error updating markdown block in ${filePath}:`, e.message);
    return false;
  }
}

function removeMarkdownBlock(filePath, blockId = 'AMIGA_IA_RULES') {
  if (!fs.existsSync(filePath)) return false;
  try {
    const originalContent = fs.readFileSync(filePath, 'utf8');
    const normalizedContent = originalContent.replace(/\r\n/g, '\n');
    const regex = new RegExp(`\\n*<!--\\s*${blockId}_START:DO_NOT_EDIT\\s*-->[\\s\\S]*?<!--\\s*${blockId}_END\\s*-->\\n*`, 'g');

    if (!regex.test(normalizedContent)) return false;

    let newContent = normalizedContent.replace(regex, '\n').trim();
    if (newContent.length > 0) {
      newContent += '\n';
      fs.writeFileSync(filePath, newContent.replace(/\n/g, os.EOL));
    } else {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch (e) {
    return false;
  }
}

function installNodeHooks(targetDir, settingsPath, options = {}) {
  const hooksDir = path.join(targetDir, 'hooks');
  if (!fs.existsSync(hooksDir)) fs.mkdirSync(hooksDir, { recursive: true });

  const sourceScripts = path.join(__dirname, '../hooks/scripts');
  const scriptFiles = ['ami-pre-tool-use.js', 'ami-post-tool-use.js'];
  for (const file of scriptFiles) {
    const srcFile = path.join(sourceScripts, file);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(hooksDir, file));
    }
  }
  const legacyScript = path.join(hooksDir, 'ami-session-start.js');
  if (fs.existsSync(legacyScript)) {
    try { fs.unlinkSync(legacyScript); } catch (e) {}
  }
  console.log(`✅ Hook scripts copied to ${hooksDir}`);

  const isAntigravity = options.targetEnv === 'antigravity' || (options.targetEnv !== 'claude' && (path.basename(settingsPath) === 'hooks.json' || (typeof geminiDir !== 'undefined' && targetDir === geminiDir)));

  // Antigravity runs hooks from the hooks.json folder and needs unquoted relative paths.
  // Claude Code gets exec form (command + args): no shell, so no quoting or path-escaping issues,
  // and an explicit platform flag so the scripts answer in Claude's hookSpecificOutput format.
  const hookEntry = (script) => isAntigravity
    ? { type: 'command', command: `node ./hooks/${script}` }
    : { type: 'command', command: 'node', args: [path.join(hooksDir, script).replace(/\\/g, '/'), '--platform', 'claude'] };

  const hooksConfig = {
    hooks: {
      PreToolUse: [{ matcher: isAntigravity ? 'Bash|PowerShell|run_command' : CLAUDE_COMMAND_MATCHER, hooks: [hookEntry('ami-pre-tool-use.js')] }],
      PostToolUse: [{ matcher: isAntigravity ? 'Edit|Write|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content' : CLAUDE_EDIT_MATCHER, hooks: [hookEntry('ami-post-tool-use.js')] }]
    }
  };

  const tmpFile = path.join(targetDir, '.amiga-hooks-tmp.json');
  fs.writeFileSync(tmpFile, JSON.stringify(hooksConfig, null, 2));
  const result = mergeSettings(settingsPath, tmpFile, options);
  if (fs.existsSync(tmpFile)) {
    fs.unlinkSync(tmpFile);
  }
  return result;
}

function installCodexHooks(targetCodexDir = codexDir) {
  const hooksDir = path.join(targetCodexDir, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const sourceScripts = path.join(__dirname, '../hooks/scripts');
  const scriptNames = ['ami-codex-pre-tool-use.js', 'ami-codex-post-tool-use.js'];
  for (const name of scriptNames) {
    fs.copyFileSync(path.join(sourceScripts, name), path.join(hooksDir, name));
  }

  const scriptCommand = (name) => `node "${path.join(hooksDir, name).replace(/\\/g, '/')}"`;
  const hooksConfig = {
    hooks: {
      PreToolUse: [{ matcher: '^Bash$', hooks: [{ type: 'command', command: scriptCommand('ami-codex-pre-tool-use.js') }] }],
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: scriptCommand('ami-codex-post-tool-use.js') }] }]
    }
  };
  const tempPath = path.join(targetCodexDir, '.amiga-codex-hooks-tmp.json');
  const hooksPath = path.join(targetCodexDir, 'hooks.json');
  fs.writeFileSync(tempPath, JSON.stringify(hooksConfig, null, 2));
  const merged = mergeSettings(hooksPath, tempPath);
  fs.unlinkSync(tempPath);
  return merged;
}

function installPwshHooks(targetDir, settingsPath, options = {}) {
  const hooksDir = path.join(targetDir, 'hooks');
  if (!fs.existsSync(hooksDir)) fs.mkdirSync(hooksDir, { recursive: true });

  const sourceScripts = path.join(__dirname, '../hooks/scripts');
  const srcFile = path.join(sourceScripts, 'ami-hooks.ps1');
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(hooksDir, 'ami-hooks.ps1'));
  }
  console.log(`✅ PowerShell hook script copied to ${hooksDir}`);

  // Exec form launches pwsh.exe directly; Claude Code's `shell` field only accepts bash or powershell
  // and is ignored when args is set.
  const scriptPath = path.join(hooksDir, 'ami-hooks.ps1').replace(/\\/g, '/');
  const pwshEntry = (event) => ({
    type: 'command',
    command: 'pwsh',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Event', event, '-Platform', 'claude']
  });
  const hooksConfig = {
    hooks: {
      PreToolUse: [{ matcher: CLAUDE_COMMAND_MATCHER, hooks: [pwshEntry('PreToolUse')] }],
      PostToolUse: [{ matcher: CLAUDE_EDIT_MATCHER, hooks: [pwshEntry('PostToolUse')] }]
    }
  };

  const tmpFile = path.join(targetDir, '.amiga-hooks-tmp-pwsh.json');
  fs.writeFileSync(tmpFile, JSON.stringify(hooksConfig, null, 2));
  const result = mergeSettings(settingsPath, tmpFile, options);
  if (fs.existsSync(tmpFile)) {
    fs.unlinkSync(tmpFile);
  }
  return result;
}

function installBashHooks(targetDir, settingsPath, options = {}) {
  const hooksDir = path.join(targetDir, 'hooks');
  if (!fs.existsSync(hooksDir)) fs.mkdirSync(hooksDir, { recursive: true });

  const sourceScripts = path.join(__dirname, '../hooks/scripts');
  const srcFile = path.join(sourceScripts, 'ami-hooks.sh');
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(hooksDir, 'ami-hooks.sh'));
  }
  console.log(`✅ Bash hook script copied to ${hooksDir}`);

  const bashCmd = (event) => `bash "${path.join(hooksDir, 'ami-hooks.sh').replace(/\\/g, '/')}" -e ${event} --platform claude`;
  const hooksConfig = {
    hooks: {
      PreToolUse: [{ matcher: CLAUDE_COMMAND_MATCHER, hooks: [{ type: 'command', shell: 'bash', command: bashCmd('PreToolUse') }] }],
      PostToolUse: [{ matcher: CLAUDE_EDIT_MATCHER, hooks: [{ type: 'command', shell: 'bash', command: bashCmd('PostToolUse') }] }]
    }
  };

  const tmpFile = path.join(targetDir, '.amiga-hooks-tmp-bash.json');
  fs.writeFileSync(tmpFile, JSON.stringify(hooksConfig, null, 2));
  const result = mergeSettings(settingsPath, tmpFile, options);
  if (fs.existsSync(tmpFile)) {
    fs.unlinkSync(tmpFile);
  }
  return result;
}

function isNewerVersion(current, latest) {
  if (!current || !latest || current === 'unknown') return false;
  const parse = (v) => v.replace(/^v/, '').split('-')[0].split('.').map(x => parseInt(x, 10) || 0);
  const c = parse(current);
  const l = parse(latest);
  for (let i = 0; i < Math.max(c.length, l.length); i++) {
    const numC = c[i] || 0;
    const numL = l[i] || 0;
    if (numL > numC) return true;
    if (numL < numC) return false;
  }
  return false;
}

function getLatestNpmVersion(packageName) {
  return new Promise((resolve) => {
    const req = https.get(`https://registry.npmjs.org/${packageName}/latest`, { timeout: 3000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          resolve(json.version || null);
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function getPackageInfo() {
  const pkgPath = path.join(__dirname, '../package.json');
  let version = 'unknown';
  let name = '@anacatavc/amiga-ia';
  if (fs.existsSync(pkgPath)) {
    try {
      const pkgData = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      version = pkgData.version || version;
      name = pkgData.name || name;
    } catch (e) {}
  }
  return { name, version };
}

function saveVersionManifest(targetDir, version, extra = {}) {
  try {
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const manifestPath = path.join(targetDir, '.amiga-version.json');
    let existing = {};
    if (fs.existsSync(manifestPath)) {
      try { existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) {}
    }
    const data = JSON.stringify({
      name: '@anacatavc/amiga-ia',
      version: version,
      installedAt: existing.installedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      installedPacks: Array.isArray(extra.installedPacks) ? Array.from(new Set(extra.installedPacks)) : (existing.installedPacks || ['essential', 'data', 'ui']),
      knownPacks: Object.keys(loadRegistry().packs || {}),
      installedExtensions: extra.installedExtensions || existing.installedExtensions || {},
      files: extra.files || existing.files || []
    }, null, 2);
    fs.writeFileSync(manifestPath, data);
  } catch (e) {
    console.error(`Could not write version manifest in ${targetDir}: ${e.message}`);
  }
}

// Receipt entries use the repo-relative layout (`skills/<name>`, `agents/<name><ext>`) on every target.
function receiptFileEntries(capabilities, agentExtension) {
  return [
    ...capabilities.skills.map(skill => `skills/${skill}`),
    ...capabilities.agents.map(agent => `agents/${agent}${agentExtension}`)
  ];
}

function hasAmigaItems(targetDir) {
  const skillsDir = path.join(targetDir, 'skills');
  const agentsDir = path.join(targetDir, 'agents');
  const pluginAgentsDir = path.join(targetDir, 'plugins', 'amiga-ia', 'agents');
  const pluginSkillsDir = path.join(targetDir, 'plugins', 'amiga-ia', 'skills');
  let found = false;
  const checkDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    try {
      const items = fs.readdirSync(dir);
      if (items.some(item => item.startsWith('ami-') || item === 'antigravity-guide' || item === 'research.md' || item === 'self.md')) {
        found = true;
      }
    } catch (e) {}
  };
  checkDir(skillsDir);
  checkDir(agentsDir);
  checkDir(pluginAgentsDir);
  checkDir(pluginSkillsDir);
  if (!found && typeof codexDir !== 'undefined' && targetDir === codexDir && typeof codexUserSkillsDir !== 'undefined') {
    checkDir(codexUserSkillsDir);
  }
  return found;
}

function getInstalledEnvironmentStatus(targetDir) {
  if (!fs.existsSync(targetDir) || !hasAmigaItems(targetDir)) {
    return { installed: false, version: null, status: 'Not configured / Not installed' };
  }
  const manifestPath = path.join(targetDir, '.amiga-version.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (data && data.version) {
        return { installed: true, version: data.version, status: `v${data.version}`, installedAt: data.installedAt };
      }
    } catch (e) {
      console.error(`Unreadable version manifest at ${manifestPath}: ${e.message}`);
    }
  }
  return { installed: true, version: 'untracked', status: 'Legacy / Untracked (installed without version manifest)' };
}

async function runDoctor() {
  const { name: pkgName, version: currentVersion } = getPackageInfo();
  console.log(pc.cyan('======================================================'));
  console.log(pc.bold(pc.white(` 🩺 Amiga IA Diagnostic Tool (Doctor) [v${currentVersion}]`)));
  console.log(pc.cyan('======================================================\n'));
  let issueCount = 0;

  // 1. Package & Environment Version Diagnostic
  console.log(pc.blue('🔍 Checking package & installed environment versions...'));
  console.log(`  📦 Executing CLI package version: ${pc.green('v' + currentVersion)}`);
  
  const claudeStatus = getInstalledEnvironmentStatus(claudeDir);
  const geminiStatus = getInstalledEnvironmentStatus(geminiDir);
  const codexStatus = getInstalledEnvironmentStatus(codexDir);
  
  const claudeReceipt = loadReceipt(claudeDir);
  const geminiReceipt = loadReceipt(geminiDir);
  const codexReceipt = loadReceipt(codexDir);

  const formatPacks = (receipt) => {
    if (!receipt || !receipt.installedPacks) return '';
    return pc.gray(` [packs: ${receipt.installedPacks.join(', ')}]`);
  };

  const formatStatus = (status, receipt) => {
    if (!status.installed) return pc.gray(`ℹ️  ${status.status}`);
    if (status.version === 'untracked') return pc.yellow(`⚠️  ${status.status}`);
    const dateStr = status.installedAt ? ` (installed ${status.installedAt.split('T')[0]})` : '';
    return pc.green(`✅ v${status.version}`) + formatPacks(receipt) + pc.gray(dateStr);
  };
  console.log(`  🤖 Claude Code installed environment: ${formatStatus(claudeStatus, claudeReceipt)}`);
  console.log(`  🤖 Antigravity installed environment: ${formatStatus(geminiStatus, geminiReceipt)}`);
  console.log(`  🤖 Codex installed environment: ${formatStatus(codexStatus, codexReceipt)}`);

  const anyInstalled = claudeStatus.installed || geminiStatus.installed || codexStatus.installed;
  let hasOutdatedOrUntrackedEnv = false;

  if (claudeStatus.installed) {
    if (claudeStatus.version === 'untracked' || isNewerVersion(claudeStatus.version, currentVersion)) {
      hasOutdatedOrUntrackedEnv = true;
      console.log(pc.yellow(`  ⚠️  WARNING: Claude Code skills/agents are outdated relative to executing package v${currentVersion} (or lacking version tracking).`));
    }
  }

  if (geminiStatus.installed) {
    if (geminiStatus.version === 'untracked' || isNewerVersion(geminiStatus.version, currentVersion)) {
      hasOutdatedOrUntrackedEnv = true;
      console.log(pc.yellow(`  ⚠️  WARNING: Antigravity skills/agents are outdated relative to executing package v${currentVersion} (or lacking version tracking).`));
    }
  }

  if (codexStatus.installed && (codexStatus.version === 'untracked' || isNewerVersion(codexStatus.version, currentVersion))) {
    hasOutdatedOrUntrackedEnv = true;
    console.log(pc.yellow(`  ⚠️  WARNING: Codex skills/agents are outdated relative to executing package v${currentVersion} (or lacking version tracking).`));
  }

  if (hasOutdatedOrUntrackedEnv) {
    console.log(pc.gray(`     Recommendation: Run 'amiga-ia-setup' and select your AI assistants to upgrade local files and sync version tracking.`));
    issueCount++;
  } else if (anyInstalled) {
    console.log(pc.green(`  ✅ All installed AI assistant environments match executing package version v${currentVersion}.`));
  }

  console.log(pc.blue('\n🔍 Checking NPM registry for updates...'));
  const latestVersion = await getLatestNpmVersion(pkgName);
  if (latestVersion) {
    if (isNewerVersion(currentVersion, latestVersion)) {
      console.log(pc.cyan(`  💡 ADVISORY: A newer version (v${latestVersion}) is available on NPM!`));
      console.log(pc.gray(`     Recommendation: Run 'npm install -g ${pkgName}@latest' to update your global package and enjoy the latest capabilities and bug fixes.`));
    } else {
      console.log(pc.green(`  ✅ Executing CLI package matches the latest published version on NPM (v${latestVersion}).`));
    }
  } else {
    console.log(pc.gray(`  ℹ️  Could not reach NPM registry to check for updates (offline or timed out).`));
  }

  // 2. Installation Health Check
  console.log(pc.blue('\n🔍 Checking Antigravity plugin configuration...'));
  const geminiPluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
  const geminiPluginAgentsDir = path.join(geminiPluginDir, 'agents');
  const geminiPluginSkillsDir = path.join(geminiPluginDir, 'skills');
  const geminiPluginAssetsDir = path.join(geminiPluginDir, 'assets');
  if (fs.existsSync(geminiPluginDir)) {
    const hasAgents = fs.existsSync(geminiPluginAgentsDir) && fs.readdirSync(geminiPluginAgentsDir).some(f => f.startsWith('ami-'));
    const hasSkills = fs.existsSync(geminiPluginSkillsDir) && fs.readdirSync(geminiPluginSkillsDir).some(f => f.startsWith('ami-'));
    const hasPluginJson = fs.existsSync(path.join(geminiPluginDir, 'plugin.json'));
    const hasReadme = fs.existsSync(path.join(geminiPluginDir, 'README.md'));
    const hasIcon = fs.existsSync(path.join(geminiPluginAssetsDir, 'icon.png'));

    let hasScalarToolsInAgents = false;
    if (hasAgents) {
      const agentFiles = fs.readdirSync(geminiPluginAgentsDir).filter(f => f.startsWith('ami-') && f.endsWith('.md'));
      for (const file of agentFiles) {
        const content = fs.readFileSync(path.join(geminiPluginAgentsDir, file), 'utf8');
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
          const toolsLine = fmMatch[1].match(/^tools:\s*(.+)$/m);
          if (toolsLine && !toolsLine[1].trim().startsWith('[')) {
            hasScalarToolsInAgents = true;
            break;
          }
        }
      }
    }

    if (hasAgents && hasSkills && hasPluginJson && hasReadme && hasIcon && !hasScalarToolsInAgents) {
      console.log(pc.green('  ✅ Antigravity plugin manifest, assets, documentation, custom agents, and skills properly configured in ~/.gemini/config/plugins/amiga-ia.'));
    } else if (hasScalarToolsInAgents) {
      console.log(pc.yellow('  ⚠️  WARNING: ~/.gemini/config/plugins/amiga-ia/agents contains scalar tools frontmatter that breaks Antigravity YAML sequence unmarshaling.'));
      console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' to re-translate agent frontmatter into YAML sequence format (tools: [...])."));
      issueCount++;
    } else {
      const missing = [];
      if (!hasAgents) missing.push('agents');
      if (!hasSkills) missing.push('skills');
      if (!hasPluginJson) missing.push('plugin.json');
      if (!hasReadme) missing.push('README.md (overview)');
      if (!hasIcon) missing.push('assets/icon.png (logo)');
      console.log(pc.yellow(`  ⚠️  WARNING: ~/.gemini/config/plugins/amiga-ia is missing: ${missing.join(', ')}.`));
      console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' to reconfigure Antigravity plugin bundle."));
      issueCount++;
    }
  } else if (geminiStatus.installed) {
    console.log(pc.yellow('  ⚠️  WARNING: Antigravity is installed but ~/.gemini/config/plugins/amiga-ia is missing.'));
    console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' to ensure Custom Agents and Skills appear in Antigravity."));
    issueCount++;
  } else {
    console.log(pc.gray('  ℹ️  Antigravity plugin not configured (Optional feature).'));
  }

  const claudeAgentsDirCheck = path.join(claudeDir, 'agents');
  if (fs.existsSync(claudeAgentsDirCheck)) {
    const installedClaudeAgents = fs.readdirSync(claudeAgentsDirCheck).filter(f => f.startsWith('ami-') && f.endsWith('.md'));
    if (installedClaudeAgents.length > 0) {
      const legacyAllowedToolsAgents = installedClaudeAgents.filter(file => {
        const content = fs.readFileSync(path.join(claudeAgentsDirCheck, file), 'utf8');
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        return fmMatch && /^allowed-tools:/m.test(fmMatch[1]);
      });
      if (legacyAllowedToolsAgents.length > 0) {
        console.log(pc.yellow(`  ⚠️  WARNING: ~/.claude/agents contains ${legacyAllowedToolsAgents.length} Amiga agent(s) using 'allowed-tools:' instead of 'tools:'. Claude Code subagents require 'tools:' to enforce least-privilege sandboxing.`));
        console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' to re-translate Claude agent frontmatter into 'tools:'."));
        issueCount++;
      } else {
        console.log(pc.green(`  ✅ Claude Code custom agents (${installedClaudeAgents.length}) use native 'tools:' frontmatter.`));
      }
    }
  }

  // 3. YAML Frontmatter Validator
  console.log(pc.blue('\n🔍 Validating YAML frontmatter for skills and agents...'));
  let invalidDefinitions = 0;

  const WRITE_MANDATORY_AGENTS = new Set([
    'ami-cleanroom-arbiter.md',
    'ami-cleanroom-builder.md',
    'ami-cleanroom-tester.md',
    'ami-data-scientist.md',
    'ami-release-manager.md',
    'ami-tech-lead.md',
    'ami-ui-builder.md'
  ]);

  const AGENT_DELEGATION_MANDATORY_AGENTS = new Set([
    'ami-cleanroom-arbiter.md',
    'ami-data-scientist.md',
    'ami-pr-reviewer.md',
    'ami-repo-auditor.md',
    'ami-tech-lead.md'
  ]);

  const validateDefinitionFrontmatter = (filepath, baseDir, typeLabel) => {
    const content = fs.readFileSync(filepath, 'utf8').replace(/^\uFEFF/, '');
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const relPath = path.relative(baseDir, filepath);
    if (!match) {
      console.log(pc.red(`❌ ERROR: Missing YAML frontmatter in ${typeLabel} ${relPath}`));
      return false;
    }
    const hasName = match[1].includes('name:');
    const hasDesc = match[1].includes('description:');
    const hasTools = match[1].includes('allowed-tools:');
    if (!hasName || !hasDesc || !hasTools) {
      console.log(pc.yellow(`⚠️  WARNING: Incomplete YAML frontmatter in ${typeLabel} ${relPath} (Missing: ${[!hasName && 'name', !hasDesc && 'description', !hasTools && 'allowed-tools'].filter(Boolean).join(', ')})`));
      return false;
    }

    if (typeLabel === 'agent') {
      const fileName = path.basename(filepath);
      if (WRITE_MANDATORY_AGENTS.has(fileName) && !hasWriteCapabilities(match[1])) {
        console.log(pc.red(`❌ ERROR: Agent ${fileName} is required to possess write/edit capabilities, but none were declared.`));
        return false;
      }
      if (AGENT_DELEGATION_MANDATORY_AGENTS.has(fileName) && !hasAgentCapabilities(match[1])) {
        console.log(pc.red(`❌ ERROR: Orchestrator agent ${fileName} is required to possess subagent delegation capabilities (Agent), but none were declared.`));
        return false;
      }
    }

    return true;
  };

  let totalSkills = 0;
  if (fs.existsSync(sourceSkillsDir)) {
    const walkSync = (dir, filelist = []) => {
      fs.readdirSync(dir).forEach(file => {
        const filepath = path.join(dir, file);
        if (fs.statSync(filepath).isDirectory()) {
          filelist = walkSync(filepath, filelist);
        } else if (file === 'SKILL.md') {
          filelist.push(filepath);
        }
      });
      return filelist;
    };
    const skillFiles = walkSync(sourceSkillsDir);
    totalSkills = skillFiles.length;
    skillFiles.forEach(file => {
      if (!validateDefinitionFrontmatter(file, sourceSkillsDir, 'skill')) {
        invalidDefinitions++;
      }
    });
  }

  let totalAgents = 0;
  if (fs.existsSync(sourceAgentsDir)) {
    const agentFiles = fs.readdirSync(sourceAgentsDir)
      .filter(file => file.endsWith('.md'))
      .map(file => path.join(sourceAgentsDir, file));
    totalAgents = agentFiles.length;
    agentFiles.forEach(file => {
      if (!validateDefinitionFrontmatter(file, sourceAgentsDir, 'agent')) {
        invalidDefinitions++;
      }
    });
  }

  if (invalidDefinitions === 0) {
    console.log(pc.green(`  ✅ All ${totalSkills} skills and ${totalAgents} agents have valid YAML frontmatter.`));
  } else {
    issueCount += invalidDefinitions;
  }

  // 4. Hooks Health Check
  console.log(pc.blue('\n🔍 Checking Claude Code hooks configuration...'));
  const claudeSettingsPath = path.join(claudeDir, 'settings.json');
  if (fs.existsSync(claudeSettingsPath)) {
    try {
      const settings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8').replace(/^\uFEFF/, ''));
      if (settings.hooks && (settings.hooks.PreToolUse || settings.hooks.PostToolUse)) {
        const isWindows = os.platform() === 'win32';
        const hookEvents = Object.values(settings.hooks).flat();
        const hookCmds = [];
        hookEvents.forEach(h => {
          if (h && h.hooks && Array.isArray(h.hooks)) {
            h.hooks.forEach(subHook => {
              if (subHook && subHook.command) hookCmds.push(subHook);
            });
          } else if (h && h.command) {
            hookCmds.push(h);
          }
        });

        const amigaHooks = hookCmds.filter(isAmigaHookEntry);
        const hasAmigaHooks = amigaHooks.length > 0;

        if (hasAmigaHooks) {
          console.log(pc.green('  ✅ Amiga IA hooks detected and settings.json is valid JSON.'));

          const entryText = (h) => [h.command, ...(Array.isArray(h.args) ? h.args : [])].join(' ');
          const isNodeEntry = (h) => h.command === 'node' || /^node\s/.test(h.command);
          const isPwshEntry = (h) => h.command === 'pwsh' || /^pwsh\s/.test(h.command) || h.shell === 'pwsh' || h.shell === 'powershell';
          const hasNodeHooks = amigaHooks.some(isNodeEntry);
          const hasPwshHooks = amigaHooks.some(h => !isNodeEntry(h) && isPwshEntry(h));
          const hasBashHooks = amigaHooks.some(h => !isNodeEntry(h) && !isPwshEntry(h));

          // Hooks written before Claude-format output existed send advisories to stderr, which Claude
          // never sees on exit 0, and older pwsh entries carry an invalid `shell` value.
          const outdated = amigaHooks.filter(h => h.shell === 'pwsh' || !entryText(h).includes('--platform claude') && !entryText(h).includes('-Platform claude'));
          if (outdated.length > 0) {
            console.log(pc.yellow(`  ⚠️  WARNING: ${outdated.length} Amiga IA hook entr${outdated.length === 1 ? 'y uses' : 'ies use'} an outdated format; Claude will not see their reminders.`));
            console.log(pc.gray("     Recommendation: Re-run 'amiga-ia-setup' and reinstall the hooks."));
            issueCount++;
          }

          // Exec-form args hold the path as one element; command strings quote it, so spaces survive either way.
          const scriptPattern = /ami-(?:pre-tool-use\.js|post-tool-use\.js|hooks\.ps1|hooks\.sh)$/;
          const referencedScripts = (h) => Array.isArray(h.args)
            ? h.args.filter(arg => typeof arg === 'string' && scriptPattern.test(arg))
            : Array.from(String(h.command).matchAll(/"([^"]*ami-(?:pre-tool-use\.js|post-tool-use\.js|hooks\.ps1|hooks\.sh))"|([^\s"']*ami-(?:pre-tool-use\.js|post-tool-use\.js|hooks\.ps1|hooks\.sh))/g), m => m[1] || m[2]);
          const missingScripts = amigaHooks
            .flatMap(referencedScripts)
            .filter(scriptPath => path.isAbsolute(scriptPath) && !fs.existsSync(scriptPath));
          if (missingScripts.length > 0) {
            console.log(pc.red(`  ❌ ERROR: Hook script(s) referenced in settings.json are missing: ${Array.from(new Set(missingScripts)).join(', ')}`));
            issueCount++;
          }

          if (hasNodeHooks) {
            console.log(pc.green('  ✅ Node.js hooks detected — universal cross-platform support.'));
          } else if (hasPwshHooks && isWindows) {
            console.log(pc.green('  ✅ PowerShell hooks detected — compatible with Windows.'));
          } else if (hasBashHooks && !isWindows) {
            console.log(pc.green('  ✅ Bash hooks detected — compatible with Unix/macOS.'));
          } else if (hasBashHooks && isWindows) {
            console.log(pc.yellow('  ⚠️  WARNING: Bash hooks detected on Windows. They may fail without Git Bash setup.'));
            console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' and select Node.js (universal) or PowerShell hooks."));
            issueCount++;
          } else if (hasPwshHooks && !isWindows) {
            console.log(pc.yellow('  ⚠️  WARNING: PowerShell hooks detected on a non-Windows OS.'));
            console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' and select Node.js (universal) or Bash hooks."));
            issueCount++;
          }
        } else {
          console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.claude/settings.json (Optional feature).'));
        }
      } else {
        console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.claude/settings.json (Optional feature).'));
      }
    } catch (e) {
      console.log(pc.red('❌ ERROR: ~/.claude/settings.json contains invalid JSON syntax.'));
      issueCount++;
    }
  } else {
    console.log(pc.gray('  ℹ️  Claude Code settings file not found (~/.claude/settings.json).'));
  }

  console.log(pc.blue('\n🔍 Checking Antigravity hooks configuration...'));
  const geminiHooksPath = path.join(geminiDir, 'hooks.json');
  if (fs.existsSync(geminiHooksPath)) {
    try {
      const geminiHooks = JSON.parse(fs.readFileSync(geminiHooksPath, 'utf8').replace(/^\uFEFF/, ''));
      if (geminiHooks.hooks && (geminiHooks.hooks.PreToolUse || geminiHooks.hooks.PostToolUse)) {
        const hookEvents = Object.values(geminiHooks.hooks).flat();
        const hookCmds = [];
        hookEvents.forEach(h => {
          if (h && h.hooks && Array.isArray(h.hooks)) {
            h.hooks.forEach(subHook => {
              if (subHook && subHook.command) hookCmds.push(subHook);
            });
          } else if (h && h.command) {
            hookCmds.push(h);
          }
        });

        const isAmigaHook = (cmd) => cmd && typeof cmd === 'string' && AMIGA_HOOK_SIGNATURES.some(sig => cmd.includes(sig));
        const hasAmigaHooks = hookCmds.some(h => isAmigaHook(h.command));

        if (hasAmigaHooks) {
          console.log(pc.green('  ✅ Amiga IA hooks detected and ~/.gemini/config/hooks.json is valid JSON.'));

          const hasMalformedQuotedPath = hookCmds.some(h => typeof h.command === 'string' && /node\s+["'].*["']/.test(h.command));
          const usesRelativePaths = hookCmds.some(h => typeof h.command === 'string' && h.command.includes('./hooks/'));

          if (hasMalformedQuotedPath) {
            console.log(pc.yellow('  ⚠️  WARNING: Antigravity hooks contain quoted script paths that may cause path resolution errors on Windows.'));
            console.log(pc.gray("     Recommendation: Run 'amiga-ia-setup' to refresh Antigravity hooks with clean relative paths."));
            issueCount++;
          } else if (usesRelativePaths) {
            console.log(pc.green('  ✅ Clean relative hook paths configured for Antigravity.'));
          }
        } else {
          console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.gemini/config/hooks.json (Optional feature).'));
        }
      } else {
        console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.gemini/config/hooks.json (Optional feature).'));
      }
    } catch (e) {
      console.log(pc.red('❌ ERROR: ~/.gemini/config/hooks.json contains invalid JSON syntax.'));
      issueCount++;
    }
  } else {
    console.log(pc.gray('  ℹ️  Antigravity hooks file not found (~/.gemini/config/hooks.json).'));
  }

  console.log(pc.blue('\n🔍 Checking Codex hooks configuration...'));
  const codexHooksPath = path.join(codexDir, 'hooks.json');
  if (fs.existsSync(codexHooksPath)) {
    try {
      const codexHooks = JSON.parse(fs.readFileSync(codexHooksPath, 'utf8').replace(/^\uFEFF/, ''));
      if (codexHooks.hooks && (codexHooks.hooks.PreToolUse || codexHooks.hooks.PostToolUse)) {
        const hookEvents = Object.values(codexHooks.hooks).flat();
        const hookCmds = [];
        hookEvents.forEach(h => {
          if (h && h.hooks && Array.isArray(h.hooks)) {
            h.hooks.forEach(subHook => {
              if (subHook && subHook.command) hookCmds.push(subHook);
            });
          } else if (h && h.command) {
            hookCmds.push(h);
          }
        });

        const isAmigaHook = (cmd) => cmd && typeof cmd === 'string' && AMIGA_HOOK_SIGNATURES.some(sig => cmd.includes(sig));
        const hasAmigaHooks = hookCmds.some(h => isAmigaHook(h.command));

        if (hasAmigaHooks) {
          console.log(pc.green('  ✅ Amiga IA hooks detected and ~/.codex/hooks.json is valid JSON.'));
          const hasNodeHooks = hookCmds.some(h => isAmigaHook(h.command) && h.command.includes('node '));
          if (hasNodeHooks) {
            console.log(pc.green('  ✅ Node.js hooks detected — universal cross-platform support.'));
          }
        } else {
          console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.codex/hooks.json (Optional feature).'));
        }
      } else {
        console.log(pc.gray('  ℹ️  No Amiga IA hooks found in ~/.codex/hooks.json (Optional feature).'));
      }
    } catch (e) {
      console.log(pc.red('❌ ERROR: ~/.codex/hooks.json contains invalid JSON syntax.'));
      issueCount++;
    }
  } else {
    console.log(pc.gray('  ℹ️  Codex hooks file not found (~/.codex/hooks.json).'));
  }

  console.log(pc.blue('\n🔍 Checking rules configuration...'));
  const claudeMdPath = path.join(claudeDir, 'CLAUDE.md');
  if (fs.existsSync(claudeMdPath)) {
    const claudeContent = fs.readFileSync(claudeMdPath, 'utf8');
    if (claudeContent.includes('AMIGA_IA_RULES_START')) {
      console.log(pc.green('  ✅ Amiga IA behavioral rules block detected in ~/.claude/CLAUDE.md.'));
    } else {
      console.log(pc.gray('  ℹ️  No Amiga IA rules block found in ~/.claude/CLAUDE.md (Optional feature).'));
    }
  } else {
    console.log(pc.gray('  ℹ️  ~/.claude/CLAUDE.md not found.'));
  }

  const geminiRulesDir = path.join(geminiDir, 'rules');
  if (fs.existsSync(geminiRulesDir) && fs.readdirSync(geminiRulesDir).some(f => f.startsWith('ami-'))) {
    console.log(pc.green('  ✅ Amiga IA declarative rules detected in ~/.gemini/config/rules/.'));
  } else {
    console.log(pc.gray('  ℹ️  No Amiga IA rules found in ~/.gemini/config/rules/ (Optional feature).'));
  }

  const codexAgentsMdPath = path.join(codexDir, 'AGENTS.md');
  if (fs.existsSync(codexAgentsMdPath)) {
    const codexContent = fs.readFileSync(codexAgentsMdPath, 'utf8');
    if (codexContent.includes('AMIGA_IA_RULES_START')) {
      console.log(pc.green('  ✅ Amiga IA behavioral rules block detected in ~/.codex/AGENTS.md.'));
    } else {
      console.log(pc.gray('  ℹ️  No Amiga IA rules block found in ~/.codex/AGENTS.md (Optional feature).'));
    }
  } else {
    console.log(pc.gray('  ℹ️  ~/.codex/AGENTS.md not found (Optional feature).'));
  }

  // 4.5. Claude Code Runtime Extensions Check (ami-claude-mods)
  console.log(pc.blue('\n🔍 Checking Claude Code runtime extensions (mods)...'));
  const claudeModsDir = path.join(claudeDir, 'mods');
  if (fs.existsSync(claudeModsDir)) {
    const mods = fs.readdirSync(claudeModsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    if (mods.length > 0) {
      console.log(pc.green(`  ✅ Claude Code mods detected in ~/.claude/mods/ (${mods.length} mods: ${mods.join(', ')})`));
    } else {
      console.log(pc.gray('  ℹ️  ~/.claude/mods/ exists but is currently empty.'));
    }
  } else {
    console.log(pc.gray('  ℹ️  No Claude Code mods directory found (~/.claude/mods/).'));
  }

  // 5. Legacy Directory Check
  const sessionsDir = path.resolve('docs', 'coding-sessions');
  if (fs.existsSync(sessionsDir)) {
    console.log(pc.blue('\n🔍 Checking project workspace for legacy structures...'));
    console.log(pc.cyan('  💡 ADVISORY: Found legacy docs/coding-sessions/ directory.'));
    console.log(pc.gray('     Recommendation: Extract any valuable architectural insights or pending tasks using the ami-manage-docs skill, and then delete docs/coding-sessions/ to save tokens and keep your repository clean.'));
  }

  console.log(pc.cyan('\n======================================================'));
  if (issueCount === 0) {
    console.log(pc.green('✨ Diagnostic complete: All checks passed smoothly!'));
  } else {
    console.log(pc.yellow(`⚠️  Diagnostic complete: Found ${issueCount} warning(s)/issue(s).`));
  }
  console.log(pc.cyan('======================================================\n'));

  const isStrict = process.argv.includes('--strict');
  if (invalidDefinitions > 0 || (isStrict && issueCount > 0)) {
    process.exitCode = 1;
  }
}

function checkLegacyDirs() {
  const sessionsDir = path.resolve('docs', 'coding-sessions');
  if (fs.existsSync(sessionsDir)) {
    console.log(pc.cyan('\n💡 ADVISORY: Found legacy docs/coding-sessions/ directory.'));
    console.log(pc.gray('   Recommendation: Extract any valuable architectural insights or pending tasks using the ami-manage-docs skill, and then delete docs/coding-sessions/ to save tokens and keep your repository clean.'));
  }
  console.log(pc.magenta('\n✨ Setup complete! Restart your AI assistant for changes to take effect.\n'));
}

function generatePluginReadme(version) {
  return `# Amiga IA — Universal Agent Skills & Subagents

Amiga IA is an ecosystem of autonomous subagents, stateless guardrail hooks, and portable declarative skills for Google Antigravity, Claude Code, and OpenAI Codex. It elevates coding agents into proactive, disciplined engineering collaborators.

---

## 🚀 Core Capabilities

- **Double-Blind Cleanroom TDD:** Decoupled implementer and tester subagents mediated by an arbiter operating strictly against frozen interface contracts (\`ami-orchestrate-cleanroom\`).
- **Interactive Architecture & Planning:** Structured interviews to resolve trade-offs, architecture blueprints, and implementation plans (\`ami-plan-feature\`, \`ami-architect-project\`).
- **Autonomous Git Hygiene & Commits:** Working tree analysis, atomic Conventional Commits, branch rebase verification, and pre-push/PR quality gates (\`ami-ship-change\`).
- **Quality & Security Audits:** Deep static and dynamic analysis, data schema validation, and technical debt classification (\`ami-audit-quality\`, \`ami-scan-tech-debt\`).
- **Release Automation:** Semantic version calculation and bilingual release notes generated directly from git history (\`ami-prepare-release\`, \`ami-release-manager\`).

---

## 🤖 Bundled Subagents

| Subagent | Role | Specialty |
| :--- | :--- | :--- |
| \`ami-tech-lead\` | Technical Lead | Master planning, architecture blueprints, contract definitions |
| \`ami-cleanroom-arbiter\` | Cleanroom Arbiter | Double-blind TDD orchestration and failure adjudication |
| \`ami-cleanroom-builder\` | Cleanroom Implementer | Isolated contract-first component implementation |
| \`ami-cleanroom-tester\` | Cleanroom QA Tester | Independent black-box test suite generation |
| \`ami-change-validator\` | Change Validator | Read-only quality, dependency, test, conflict, and PR readiness checks |
| \`ami-release-manager\` | Release Manager | Atomic versioning, changelog compilation, and GitHub releases |
| \`ami-pr-reviewer\` | PR Reviewer | Autonomous code review with multi-tier criticality analysis |
| \`ami-repo-auditor\` | Repository Auditor | Deep technical debt, architectural smell, and dead code audit |
| \`ami-data-scientist\` | Data Scientist | SQL query optimization, ETL profiling, and data schema contracts |
| \`ami-expert-council\` | Expert Council | Single-pass orthogonal trade-off and premortem analysis |
| \`ami-ui-builder\` | UI Builder | Self-contained HTML5/Tailwind living visual specifications |
| \`ami-adversarial-verifier\` | Adversarial Verifier | Hypothesis falsification, edge-case probing, and stress testing |

---

## ⚡ Quick Start Prompts

Use the starter prompt buttons above or type in chat:
- \`"Review my uncommitted changes and organize conventional commits"\`
- \`"Plan a new feature with interactive architecture guidance"\`
- \`"Run double-blind cleanroom TDD on this component"\`
`;
}

function parseInstallArgs(args = []) {
  const parsed = {
    assistants: null,
    packs: null,
    packsByAssistant: {},
    installAll: false,
    essentialOnly: false,
    claudeMods: null,
    nonInteractive: false,
    withRules: false,
    withHooks: false
  };

  // `--packs essential,ui` applies to every assistant; `--packs claude=essential,ui` (repeatable)
  // applies to one assistant and wins over the global list for it.
  const applyPacksValue = (value) => {
    const splitList = (list) => list.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const scoped = value.match(/^([a-z]+)[=:](.*)$/i);
    const assistant = scoped ? normalizeAssistant(scoped[1]) : null;
    if (scoped && assistant) {
      parsed.packsByAssistant[assistant] = splitList(scoped[2]);
    } else {
      parsed.packs = splitList(value);
    }
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i].toLowerCase();
    if (a === '--packs' || a === '-p') {
      const val = args[i + 1];
      if (val && !val.startsWith('-')) {
        applyPacksValue(val);
        i++;
      }
    } else if (a.startsWith('--packs=')) {
      applyPacksValue(a.slice('--packs='.length));
    } else if (a.startsWith('-p=')) {
      applyPacksValue(a.slice('-p='.length));
    } else if (a === '--all') {
      parsed.installAll = true;
    } else if (a === '--essential-only') {
      parsed.essentialOnly = true;
    } else if (a === '--assistants' || a === '-a') {
      const val = args[i + 1];
      if (val && !val.startsWith('-')) {
        parsed.assistants = val.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        i++;
      }
    } else if (a.startsWith('--assistants=') || a.startsWith('-a=')) {
      const prefix = a.startsWith('--assistants=') ? '--assistants=' : '-a=';
      parsed.assistants = a.slice(prefix.length).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    } else if (a === '--claude-mods' || a === '--mods') {
      parsed.claudeMods = true;
    } else if (a === '--no-claude-mods' || a === '--no-mods') {
      parsed.claudeMods = false;
    } else if (a === '-y' || a === '--yes' || a === '--non-interactive') {
      parsed.nonInteractive = true;
    } else if (a === '--with-rules') {
      parsed.withRules = true;
    } else if (a === '--with-hooks') {
      parsed.withHooks = true;
    }
  }

  if (parsed.installAll) {
    parsed.packs = normalizePackList(Object.keys(loadRegistry().packs || {}));
  } else if (parsed.essentialOnly) {
    parsed.packs = ['essential'];
  }

  if (parsed.assistants) {
    parsed.assistants = Array.from(new Set(parsed.assistants.map(normalizeAssistant).filter(Boolean)));
  }

  return parsed;
}

function getPackPromptOptions() {
  const packs = loadRegistry().packs || {};
  return Object.entries(packs).map(([id, pack]) => ({
    label: `${pack.name || id} (${id}) — ${pack.description || ''}`,
    value: id
  }));
}

const ASSISTANT_LABELS = { claude: 'Claude Code', antigravity: 'Antigravity', codex: 'Codex' };

function assistantTargetDir(assistant) {
  return { claude: claudeDir, antigravity: geminiDir, codex: codexDir }[assistant];
}

// The packs an assistant already has, so a reinstall offers the user's previous choice.
function previousPacksFor(assistant) {
  const receipt = loadReceipt(assistantTargetDir(assistant));
  return receipt && Array.isArray(receipt.installedPacks) && receipt.installedPacks.length > 0
    ? migratePackSelection(receipt.installedPacks, receipt.knownPacks)
    : normalizePackList(getDefaultPacks());
}

async function promptPacks(message, initialValues) {
  const chosen = await multiselect({ message, options: getPackPromptOptions(), initialValues, required: true });
  if (isCancel(chosen)) process.exit(0);
  return chosen;
}

// Per-assistant flag > global flag > interactive choice > previous install (or defaults) when non-interactive.
async function resolvePacksPerAssistant(choices, options) {
  const byAssistant = options.packsByAssistant || {};
  const result = {};
  const unresolved = choices.filter(a => !byAssistant[a] && !(options.packs && options.packs.length));

  for (const assistant of choices) {
    if (byAssistant[assistant]) result[assistant] = normalizePackList(byAssistant[assistant]);
    else if (options.packs && options.packs.length) result[assistant] = normalizePackList(options.packs);
  }

  if (unresolved.length > 0) {
    if (options.nonInteractive) {
      for (const assistant of unresolved) result[assistant] = previousPacksFor(assistant);
    } else if (unresolved.length === 1) {
      result[unresolved[0]] = normalizePackList(await promptPacks(`Which domain packs do you want to install for ${ASSISTANT_LABELS[unresolved[0]]}?`, previousPacksFor(unresolved[0])));
    } else {
      const sameForAll = await confirm({ message: 'Install the same domain packs for every selected assistant?', initialValue: true });
      if (isCancel(sameForAll)) process.exit(0);
      if (sameForAll) {
        const shared = normalizePackList(await promptPacks('Which domain packs do you want to install?', previousPacksFor(unresolved[0])));
        for (const assistant of unresolved) result[assistant] = shared;
      } else {
        for (const assistant of unresolved) {
          result[assistant] = normalizePackList(await promptPacks(`Which domain packs do you want to install for ${ASSISTANT_LABELS[assistant]}?`, previousPacksFor(assistant)));
        }
      }
    }
  }

  for (const assistant of choices) {
    const packs = result[assistant];
    console.log(pc.cyan(`📦 ${ASSISTANT_LABELS[assistant]}: [${packs.join(', ')}]`));
    for (const { pack, missing } of getMissingPackUses(packs)) {
      console.log(pc.yellow(`   ⚠️ '${pack}' delegates to '${missing}', which is not selected; those steps fall back to inline work.`));
    }
  }
  return result;
}

const ASSISTANT_PROMPT_OPTIONS = [
  { label: 'Antigravity (Gemini)', value: 'antigravity' },
  { label: 'Claude Code', value: 'claude' },
  { label: 'Codex (experimental)', value: 'codex' }
];

const DEFAULT_ASSISTANT_CHOICES = ['antigravity'];

async function runInstall(options = {}) {
  const { version: currentVersion } = getPackageInfo();
  console.log(pc.cyan('======================================================'));
  console.log(pc.bold(pc.white(` 🌟 Welcome to Amiga IA Setup Wizard [v${currentVersion}]`)));
  console.log(pc.cyan('======================================================'));
  console.log('This wizard will install the Amiga IA Universal Agent Skills');
  console.log('into your local AI environments.\n');

  let choices = options.assistants;
  if (!choices || choices.length === 0) {
    choices = await multiselect({
      message: 'Which assistants do you want to configure?',
      options: ASSISTANT_PROMPT_OPTIONS,
      initialValues: DEFAULT_ASSISTANT_CHOICES,
      required: true
    });
    if (isCancel(choices)) process.exit(0);
  }

  // Domain packs are chosen per assistant; each one's receipt records its own selection.
  console.log('');
  const packsByAssistant = await resolvePacksPerAssistant(choices, options);
  console.log('');

  let installClaudeModsExt = options.claudeMods;
  if (choices.includes('claude') && installClaudeModsExt === null && !options.nonInteractive) {
    installClaudeModsExt = await confirm({
      message: 'Install recommended Claude Code runtime extension (claude-mods)?',
      initialValue: true
    });
    if (isCancel(installClaudeModsExt)) process.exit(0);
  }

  if (choices.includes('claude')) {
    console.log(pc.blue('\nInstalling for Claude Code...'));
    const selectedPacks = packsByAssistant.claude;
    const packCapabilities = getAllPackCapabilities(selectedPacks);
    const claudeSkillsDir = path.join(claudeDir, 'skills');
    const claudeAgentsDir = path.join(claudeDir, 'agents');
    if (!fs.existsSync(claudeSkillsDir)) fs.mkdirSync(claudeSkillsDir, { recursive: true });
    if (!fs.existsSync(claudeAgentsDir)) fs.mkdirSync(claudeAgentsDir, { recursive: true });

    const claudeOwned = getOwnedAmigaNames(loadReceipt(claudeDir));
    cleanUnselectedPackFiles(claudeSkillsDir, packCapabilities.skills, true, claudeOwned);
    cleanUnselectedPackFiles(claudeAgentsDir, packCapabilities.agents.map(a => `${a}.md`), true, claudeOwned);
    cleanOrphanedFiles(sourceSkillsDir, claudeSkillsDir, true, claudeOwned);
    cleanOrphanedFiles(sourceAgentsDir, claudeAgentsDir, true, claudeOwned);

    const claudeCopyOptions = { claudeSkillsDir };
    for (const skill of packCapabilities.skills) {
      const src = path.join(sourceSkillsDir, skill);
      const dest = path.join(claudeSkillsDir, skill);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'claude', claudeCopyOptions);
    }
    for (const agent of packCapabilities.agents) {
      const src = path.join(sourceAgentsDir, `${agent}.md`);
      const dest = path.join(claudeAgentsDir, `${agent}.md`);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'claude', claudeCopyOptions);
    }

    if (installClaudeModsExt) {
      try {
        const claudeSettings = path.join(claudeDir, 'settings.json');
        const backupPath = path.join(claudeDir, 'settings.json.amiga-backup');
        if (fs.existsSync(claudeSettings) && !fs.existsSync(backupPath)) {
          fs.copyFileSync(claudeSettings, backupPath);
          console.log(pc.green('✅ Backup created at ~/.claude/settings.json.amiga-backup'));
        }
        const modRes = installClaudeMods(claudeDir);
        const settingsNote = modRes.settingsUpdated ? ' and registered CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json' : '';
        console.log(pc.green(`✅ Installed ${modRes.installedMods.length} Claude Code mod(s) (v${modRes.version}) to ~/.claude/mods/${settingsNote}.`));
        if (modRes.settingsReason === 'invalid-json') {
          console.log(pc.yellow('⚠️ Could not register CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json (invalid JSON).'));
        }
      } catch (e) {
        console.log(pc.yellow(`⚠️ Claude Code mods installation skipped: ${e.message}`));
      }
    }

    saveVersionManifest(claudeDir, currentVersion, { installedPacks: selectedPacks, files: receiptFileEntries(packCapabilities, '.md') });
    console.log(pc.green(`✅ Skills and Agents directories successfully configured [packs: ${selectedPacks.join(', ')}].`));

    const claudeRuleContent = `## Amiga IA Universal Directives
- **Skills & Subagents:** Inspect and proactively invoke \`ami-*\` skills and specialized subagents for planning, coding sessions, git hygiene, documentation, PR reviews, and releases.
- **Workflow Orchestration:** When handling complex tasks or release lifecycles, use main-session orchestrators (\`ami-ship-change\`) and specialized subagents (\`ami-change-validator\`, \`ami-release-manager\`, \`ami-tech-lead\`).
- **Clean Commits:** Follow Conventional Commits in English (\`feat:\`, \`fix:\`, \`chore:\`, \`refactor:\`).`;

    let installClaudeRules = Boolean(options.withRules);
    if (!options.nonInteractive) {
      installClaudeRules = await confirm({ message: 'Install recommended Amiga IA behavioral rules in ~/.claude/CLAUDE.md?', initialValue: true });
      if (isCancel(installClaudeRules)) process.exit(0);
    }
    if (installClaudeRules) {
      if (!fs.existsSync(claudeDir)) fs.mkdirSync(claudeDir, { recursive: true });
      const claudeMdPath = path.join(claudeDir, 'CLAUDE.md');
      const merged = mergeMarkdownBlock(claudeMdPath, claudeRuleContent, 'AMIGA_IA_RULES');
      if (merged) {
        console.log(pc.green('✅ Amiga IA behavioral rules successfully merged into ~/.claude/CLAUDE.md.'));
      } else {
        console.log(pc.yellow('⚠️ Could not update ~/.claude/CLAUDE.md.'));
      }
    } else {
      console.log(pc.gray(`⏭️ Rules installation skipped for Claude Code.${options.nonInteractive ? ' Re-run with --with-rules to include them.' : ''}`));
    }

    if (fs.existsSync(sourceSettingsPath)) {
      let installHooks = Boolean(options.withHooks);
      if (!options.nonInteractive) {
        console.log('\nClaude Code supports powerful background Hooks (Pre-commit checks, context restoring).');
        installHooks = await confirm({ message: 'Install recommended Amiga IA Hooks? (We will merge them and create a backup)', initialValue: true });
        if (isCancel(installHooks)) process.exit(0);
      }
      if (installHooks) {
        if (!fs.existsSync(claudeDir)) fs.mkdirSync(claudeDir, { recursive: true });
        
        const claudeSettings = path.join(claudeDir, 'settings.json');
        const backupPath = path.join(claudeDir, 'settings.json.amiga-backup');
        
        if (fs.existsSync(claudeSettings) && !fs.existsSync(backupPath)) {
          fs.copyFileSync(claudeSettings, backupPath);
          console.log(pc.green('✅ Backup created at ~/.claude/settings.json.amiga-backup'));
        }
        
        // Non-interactive installs always use the universal Node.js engine.
        let engine = 'n';
        if (!options.nonInteractive) {
          engine = await select({
            message: 'Which hook engine should be used?',
            options: [
              { label: 'Node.js (Universal - works on any OS) ← recommended', value: 'n' },
              { label: 'Bash (macOS/Linux)', value: 'b' },
              { label: 'PowerShell (Windows)', value: 'p' }
            ]
          });
          if (isCancel(engine)) process.exit(0);
        }

        let merged = false;
        if (engine === 'b') {
          merged = installBashHooks(claudeDir, claudeSettings);
        } else if (engine === 'p') {
          merged = installPwshHooks(claudeDir, claudeSettings);
        } else {
          merged = installNodeHooks(claudeDir, claudeSettings, { targetEnv: 'claude' });
        }

        if (merged) {
          console.log(pc.green('✅ Hooks successfully configured and merged into settings.json.'));
        } else {
          console.log(pc.yellow('⚠️ Hooks merge skipped due to JSON parse error.'));
        }
      } else {
        console.log(pc.gray(`⏭️ Hooks installation skipped.${options.nonInteractive ? ' Re-run with --with-hooks to include them.' : ''}`));
      }
    }
  }

  if (choices.includes('antigravity')) {
    console.log(pc.blue('\nInstalling for Antigravity...'));
    const selectedPacks = packsByAssistant.antigravity;
    const packCapabilities = getAllPackCapabilities(selectedPacks);
    const geminiPluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
    const geminiPluginAgentsDir = path.join(geminiPluginDir, 'agents');
    const geminiPluginSkillsDir = path.join(geminiPluginDir, 'skills');
    const geminiPluginAssetsDir = path.join(geminiPluginDir, 'assets');

    if (!fs.existsSync(geminiPluginAgentsDir)) {
      fs.mkdirSync(geminiPluginAgentsDir, { recursive: true });
    }
    if (!fs.existsSync(geminiPluginSkillsDir)) {
      fs.mkdirSync(geminiPluginSkillsDir, { recursive: true });
    }
    if (!fs.existsSync(geminiPluginAssetsDir)) {
      fs.mkdirSync(geminiPluginAssetsDir, { recursive: true });
    }

    const pluginManifest = {
      name: 'amiga-ia',
      displayName: 'Amiga IA',
      version: currentVersion,
      description: 'Amiga IA Universal Agent Skills & Subagents for Antigravity, Claude Code, and Codex',
      logo: 'assets/icon.png',
      suggestedPrompts: [
        'Review uncommitted changes and organize conventional commits with ami-ship-change',
        'Architect and plan a new feature with interactive guidance using ami-plan-feature',
        'Run double-blind cleanroom TDD with ami-orchestrate-cleanroom'
      ],
      keywords: [
        'skills',
        'agents',
        'orchestrator',
        'git',
        'cleanroom',
        'code-quality',
        'antigravity'
      ],
      author: {
        name: 'Ana Catalina',
        url: 'https://ana-catalina.com'
      },
      homepage: 'https://amiga-ia.ana-catalina.com',
      repository: 'https://github.com/AnaCataVC/amiga-ia',
      license: 'MIT'
    };
    fs.writeFileSync(path.join(geminiPluginDir, 'plugin.json'), JSON.stringify(pluginManifest, null, 2));

    const sourceIcon = path.join(__dirname, '../icon.png');
    if (fs.existsSync(sourceIcon)) {
      fs.copyFileSync(sourceIcon, path.join(geminiPluginAssetsDir, 'icon.png'));
    }

    fs.writeFileSync(path.join(geminiPluginDir, 'README.md'), generatePluginReadme(currentVersion));

    const geminiOwned = getOwnedAmigaNames(loadReceipt(geminiDir));
    cleanUnselectedPackFiles(geminiPluginSkillsDir, packCapabilities.skills, true, geminiOwned);
    cleanUnselectedPackFiles(geminiPluginAgentsDir, packCapabilities.agents.map(a => `${a}.md`), true, geminiOwned);
    cleanOrphanedFiles(sourceSkillsDir, geminiPluginSkillsDir, true, geminiOwned);
    cleanOrphanedFiles(sourceAgentsDir, geminiPluginAgentsDir, true, geminiOwned);

    for (const skill of packCapabilities.skills) {
      const src = path.join(sourceSkillsDir, skill);
      const dest = path.join(geminiPluginSkillsDir, skill);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'antigravity');
    }
    for (const agent of packCapabilities.agents) {
      const src = path.join(sourceAgentsDir, `${agent}.md`);
      const dest = path.join(geminiPluginAgentsDir, `${agent}.md`);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'antigravity');
    }

    // Clean legacy loose skills and agents from ~/.gemini/config/ to consolidate into plugin bundle
    const looseSkillsDir = path.join(geminiDir, 'skills');
    const looseAgentsDir = path.join(geminiDir, 'agents');
    if (fs.existsSync(looseSkillsDir)) {
      deleteMatchingFiles(sourceSkillsDir, looseSkillsDir);
    }
    if (fs.existsSync(looseAgentsDir)) {
      deleteMatchingFiles(sourceAgentsDir, looseAgentsDir);
    }

    saveVersionManifest(geminiDir, currentVersion, { installedPacks: selectedPacks, files: receiptFileEntries(packCapabilities, '.md') });
    console.log(pc.green(`✅ Plugin bundle successfully configured for Antigravity at ~/.gemini/config/plugins/amiga-ia/ [packs: ${selectedPacks.join(', ')}]`));

    let installAntigravityRules = Boolean(options.withRules);
    if (!options.nonInteractive) {
      installAntigravityRules = await confirm({ message: 'Install recommended Amiga IA rules in ~/.gemini/config/rules/?', initialValue: true });
      if (isCancel(installAntigravityRules)) process.exit(0);
    }
    if (installAntigravityRules) {
      cleanOrphanedFiles(sourceRulesDir, path.join(geminiDir, 'rules'));
      copyRecursiveSync(sourceRulesDir, path.join(geminiDir, 'rules'), 'antigravity');
      console.log(pc.green('✅ Rules directory successfully configured at ~/.gemini/config/rules/'));
    } else {
      console.log(pc.gray(`⏭️ Rules installation skipped for Antigravity.${options.nonInteractive ? ' Re-run with --with-rules to include them.' : ''}`));
    }

    if (fs.existsSync(sourceSettingsPath)) {
      let installHooks = Boolean(options.withHooks);
      if (!options.nonInteractive) {
        console.log('\nAntigravity supports background Hooks via universal Node.js scripts (Pre-commit reminders, Debug statement checks).');
        installHooks = await confirm({ message: 'Install recommended universal Amiga IA Hooks for Antigravity?', initialValue: true });
        if (isCancel(installHooks)) process.exit(0);
      }
      if (installHooks) {
        if (!fs.existsSync(geminiDir)) fs.mkdirSync(geminiDir, { recursive: true });
        const geminiSettings = path.join(geminiDir, 'hooks.json');
        const merged = installNodeHooks(geminiDir, geminiSettings, { targetEnv: 'antigravity' });
        if (merged) {
          console.log(pc.green('✅ Universal Node.js Hooks successfully configured at ~/.gemini/config/hooks.json.'));
        } else {
          console.log(pc.yellow('⚠️ Hooks configuration skipped due to JSON parse error.'));
        }
      } else {
        console.log(pc.gray(`⏭️ Hooks installation skipped for Antigravity.${options.nonInteractive ? ' Re-run with --with-hooks to include them.' : ''}`));
      }
    }
  }

  if (choices.includes('codex')) {
    console.log(pc.blue('\nInstalling for Codex...'));
    const selectedPacks = packsByAssistant.codex;
    const packCapabilities = getAllPackCapabilities(selectedPacks);
    const codexAgentsDir = path.join(codexDir, 'agents');
    if (!fs.existsSync(codexUserSkillsDir)) fs.mkdirSync(codexUserSkillsDir, { recursive: true });
    if (!fs.existsSync(codexAgentsDir)) fs.mkdirSync(codexAgentsDir, { recursive: true });

    const codexOwned = getOwnedAmigaNames(loadReceipt(codexDir));
    cleanUnselectedPackFiles(codexUserSkillsDir, packCapabilities.skills, true, codexOwned);
    cleanUnselectedPackFiles(codexAgentsDir, packCapabilities.agents.map(a => `${a}.toml`), true, codexOwned);
    cleanOrphanedFiles(sourceCodexSkillsDir, codexUserSkillsDir, true, codexOwned);
    cleanOrphanedFiles(sourceCodexAgentsDir, codexAgentsDir, true, codexOwned);

    for (const skill of packCapabilities.skills) {
      const src = path.join(sourceCodexSkillsDir, skill);
      const dest = path.join(codexUserSkillsDir, skill);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'codex', { codexUserSkillsDir });
    }
    for (const agent of packCapabilities.agents) {
      const src = path.join(sourceCodexAgentsDir, `${agent}.toml`);
      const dest = path.join(codexAgentsDir, `${agent}.toml`);
      if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'codex', { codexUserSkillsDir });
    }
    saveVersionManifest(codexDir, currentVersion, { installedPacks: selectedPacks, files: receiptFileEntries(packCapabilities, '.toml') });
    console.log(pc.green(`✅ Codex skills installed in ~/.agents/skills/ and custom subagents in ~/.codex/agents/ [packs: ${selectedPacks.join(', ')}].`));

    const codexRuleContent = `## Amiga IA Universal Directives
- **Skills & Subagents:** Inspect and proactively invoke \`ami-*\` skills and custom subagents for planning, coding sessions, git hygiene, documentation, PR reviews, and releases.
- **Workflow Orchestration:** When handling complex tasks or release lifecycles, use main-session orchestrators (\`ami-ship-change\`) and specialized subagents (\`ami-change-validator\`, \`ami-release-manager\`, \`ami-tech-lead\`).
- **Clean Commits:** Follow Conventional Commits in English (\`feat:\`, \`fix:\`, \`chore:\`, \`refactor:\`).`;

    let installCodexRules = Boolean(options.withRules);
    if (!options.nonInteractive) {
      installCodexRules = await confirm({ message: 'Install recommended Amiga IA behavioral rules in ~/.codex/AGENTS.md?', initialValue: true });
      if (isCancel(installCodexRules)) process.exit(0);
    }
    if (installCodexRules) {
      if (!fs.existsSync(codexDir)) fs.mkdirSync(codexDir, { recursive: true });
      const codexAgentsMdPath = path.join(codexDir, 'AGENTS.md');
      const merged = mergeMarkdownBlock(codexAgentsMdPath, codexRuleContent, 'AMIGA_IA_RULES');
      if (merged) {
        console.log(pc.green('✅ Amiga IA behavioral rules successfully merged into ~/.codex/AGENTS.md.'));
      } else {
        console.log(pc.yellow('⚠️ Could not update ~/.codex/AGENTS.md.'));
      }
    } else {
      console.log(pc.gray(`⏭️ Rules installation skipped for Codex.${options.nonInteractive ? ' Re-run with --with-rules to include them.' : ''}`));
    }

    let installCodexHooksChoice = Boolean(options.withHooks);
    if (!options.nonInteractive) {
      installCodexHooksChoice = await confirm({ message: 'Install Amiga IA advisory hooks for Codex? Codex will ask you to review and trust them before their first run.', initialValue: true });
      if (isCancel(installCodexHooksChoice)) process.exit(0);
    }
    if (installCodexHooksChoice) {
      const merged = installCodexHooks();
      if (merged) console.log(pc.green('✅ Codex lifecycle hooks configured in ~/.codex/hooks.json.'));
    } else if (options.nonInteractive) {
      console.log(pc.gray('⏭️ Hooks installation skipped for Codex. Re-run with --with-hooks to include them.'));
    }
  }

  checkLegacyDirs();
}

async function runUninstall() {
  console.log(pc.blue('\nUninstalling package files from AI assistants...'));
  let uninstalledSomething = false;

  if (fs.existsSync(codexDir) || fs.existsSync(codexUserSkillsDir)) {
    deleteMatchingFiles(sourceCodexSkillsDir, codexUserSkillsDir);
    deleteMatchingFiles(sourceCodexAgentsDir, path.join(codexDir, 'agents'));
    const codexHooksDir = path.join(codexDir, 'hooks');
    for (const script of ['ami-codex-pre-tool-use.js', 'ami-codex-post-tool-use.js']) {
      const scriptPath = path.join(codexHooksDir, script);
      if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
    }
    const codexHooksPath = path.join(codexDir, 'hooks.json');
    removeAmigaHooks(codexHooksPath);
    const codexManifest = path.join(codexDir, '.amiga-version.json');
    if (fs.existsSync(codexManifest)) {
      try { fs.unlinkSync(codexManifest); } catch (e) {}
    }
    const codexAgentsMd = path.join(codexDir, 'AGENTS.md');
    const removedCodexBlock = removeMarkdownBlock(codexAgentsMd, 'AMIGA_IA_RULES');
    if (removedCodexBlock) {
      console.log(pc.green('✅ Removed Amiga IA rules block from ~/.codex/AGENTS.md.'));
    }
    console.log(pc.green('✅ Codex skills and custom subagents removed.'));
    uninstalledSomething = true;
  }

  if (fs.existsSync(claudeDir)) {
    const modsRemoval = removeClaudeMods(claudeDir);
    if (modsRemoval.removedCount > 0) {
      console.log(pc.green(`✅ Removed ${modsRemoval.removedCount} Claude Code mod(s) from ~/.claude/mods/.`));
    }
    deleteMatchingFiles(sourceSkillsDir, path.join(claudeDir, 'skills'));
    deleteMatchingFiles(sourceAgentsDir, path.join(claudeDir, 'agents'));
    const claudeManifest = path.join(claudeDir, '.amiga-version.json');
    if (fs.existsSync(claudeManifest)) {
      try { fs.unlinkSync(claudeManifest); } catch (e) {}
    }
    const sourceScriptsDir = path.join(__dirname, '../hooks/scripts');
    if (fs.existsSync(sourceScriptsDir)) {
      deleteMatchingFiles(sourceScriptsDir, path.join(claudeDir, 'hooks'));
    }
    console.log(pc.green('✅ Claude Code skills and hook scripts removed.'));

    const claudeMd = path.join(claudeDir, 'CLAUDE.md');
    const removedClaudeBlock = removeMarkdownBlock(claudeMd, 'AMIGA_IA_RULES');
    if (removedClaudeBlock) {
      console.log(pc.green('✅ Removed Amiga IA rules block from ~/.claude/CLAUDE.md.'));
    }
    
    const removeHooks = await confirm({ message: 'Do you want to remove the Amiga IA Hooks from Claude Code settings?', initialValue: true });
    if (isCancel(removeHooks)) process.exit(0);
    if (removeHooks) {
      const claudeSettings = path.join(claudeDir, 'settings.json');
      const backupPath = path.join(claudeDir, 'settings.json.amiga-backup');
      
      const cleaned = removeAmigaHooks(claudeSettings);
      // The backup is the user's only copy of settings.json from before Amiga touched it; keep it.
      if (fs.existsSync(backupPath)) {
        console.log(pc.gray('ℹ️ Kept ~/.claude/settings.json.amiga-backup (your settings before the first Amiga install).'));
      }
      if (cleaned) {
        console.log(pc.green('✅ Removed Amiga IA hooks from settings.json.'));
      } else if (fs.existsSync(claudeSettings)) {
        console.log(pc.gray('ℹ️ No Amiga IA hooks found in settings.json to remove.'));
      } else {
        console.log(pc.gray('ℹ️ settings.json not found.'));
      }
    }
    uninstalledSomething = true;
  }

  if (fs.existsSync(geminiDir)) {
    const geminiPluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
    deleteMatchingFiles(sourceSkillsDir, path.join(geminiDir, 'skills'));
    deleteMatchingFiles(sourceAgentsDir, path.join(geminiDir, 'agents'));
    deleteMatchingFiles(sourceRulesDir, path.join(geminiDir, 'rules'));
    const geminiManifest = path.join(geminiDir, '.amiga-version.json');
    if (fs.existsSync(geminiManifest)) {
      try { fs.unlinkSync(geminiManifest); } catch (e) {}
    }
    const sourceScriptsDir = path.join(__dirname, '../hooks/scripts');
    if (fs.existsSync(sourceScriptsDir)) {
      deleteMatchingFiles(sourceScriptsDir, path.join(geminiDir, 'hooks'));
    }
    if (fs.existsSync(geminiPluginDir)) {
      fs.rmSync(geminiPluginDir, { recursive: true, force: true });
    }
    console.log(pc.green('✅ Antigravity skills, agents, rules, and hook scripts removed.'));

    const geminiHooksConfig = path.join(geminiDir, 'hooks.json');
    if (fs.existsSync(geminiHooksConfig)) {
      const removeGeminiHooks = await confirm({ message: 'Do you want to remove the Amiga IA Hooks config from Antigravity (~/.gemini/config/hooks.json)?', initialValue: true });
      if (isCancel(removeGeminiHooks)) process.exit(0);
      if (removeGeminiHooks) {
        try {
          fs.unlinkSync(geminiHooksConfig);
          console.log(pc.green('✅ Removed ~/.gemini/config/hooks.json.'));
        } catch (e) {
          console.log(pc.yellow('⚠️ Could not remove ~/.gemini/config/hooks.json.'));
        }
      }
    }
    uninstalledSomething = true;
  }

  if (uninstalledSomething) {
    console.log(pc.green('✅ Uninstallation complete. Safe deletion applied.'));
    console.log(pc.magenta('\n✨ Setup complete! Restart your AI assistant for changes to take effect.\n'));
  } else {
    console.log(pc.gray('ℹ️ No installations found to remove.'));
  }
}

async function runList() {
  const registry = loadRegistry();
  const { version: currentVersion } = getPackageInfo();

  console.log(pc.cyan('======================================================'));
  console.log(pc.bold(pc.white(` 📋 Amiga IA Ecosystem Catalog [v${currentVersion}]`)));
  console.log(pc.cyan('======================================================\n'));

  console.log(pc.bold(pc.blue('📦 Domain Packs:')));
  for (const [id, pack] of Object.entries(registry.packs || {})) {
    console.log(`\n  ${pc.bold(pc.green(id))} — ${pack.name}`);
    console.log(pc.gray(`    ${pack.description}`));
    console.log(`    Agents (${pack.agents.length}): ${pack.agents.map(a => pc.cyan(a)).join(', ')}`);
    console.log(`    Skills (${pack.skills.length}): ${pack.skills.map(s => pc.yellow(s)).join(', ')}`);
  }

  console.log(pc.bold(pc.blue('\n\n🔌 Runtime Extensions:')));
  for (const [id, ext] of Object.entries(registry.extensions || {})) {
    console.log(`\n  ${pc.bold(pc.magenta(id))} — ${ext.name} (Platform: ${ext.platform})`);
    console.log(pc.gray(`    ${ext.description}`));
    if (ext.mods) {
      console.log(`    Mods (${ext.mods.length}): ${ext.mods.map(m => pc.cyan(m)).join(', ')}`);
    }
  }

  console.log(pc.bold(pc.blue('\n\n🤖 Local Assistant Installation Status:')));
  const claudeReceipt = loadReceipt(claudeDir);
  const geminiReceipt = loadReceipt(geminiDir);
  const codexReceipt = loadReceipt(codexDir);

  const formatAss = (name, receipt) => {
    if (!receipt || !receipt.installedPacks) {
      console.log(`  - ${name}: ${pc.gray('Not installed')}`);
    } else {
      const packs = receipt.installedPacks.join(', ');
      const exts = receipt.installedExtensions ? Object.keys(receipt.installedExtensions).join(', ') : '';
      console.log(`  - ${name} (v${receipt.version}): ${pc.green('Installed')} | Packs: [${pc.cyan(packs)}]${exts ? ' | Extensions: [' + pc.magenta(exts) + ']' : ''}`);
    }
  };

  formatAss('Claude Code', claudeReceipt);
  formatAss('Antigravity', geminiReceipt);
  formatAss('OpenAI Codex', codexReceipt);
  console.log('\n');
}

// After a pack is added or removed, an assistant can be left with a pack whose delegation target is gone.
function warnPackGaps(assistant) {
  const receipt = loadReceipt(assistantTargetDir(assistant));
  if (!receipt || !Array.isArray(receipt.installedPacks)) return;
  for (const { pack, missing } of getMissingPackUses(receipt.installedPacks)) {
    console.log(pc.yellow(`     ⚠️ '${pack}' delegates to '${missing}', which is not installed for ${ASSISTANT_LABELS[assistant]}; those steps fall back to inline work.`));
  }
}

const assistantFilter = (assistants) => (assistant) => !assistants || assistants.length === 0 || assistants.includes(assistant);

async function runAdd(target, options = {}) {
  const wants = assistantFilter(options.assistants);
  const registry = loadRegistry();

  if (!target) {
    const choices = [];
    for (const [id, pack] of Object.entries(registry.packs || {})) {
      choices.push({
        label: `Pack: ${pack.name} (${id})`,
        value: id,
        hint: `${pack.skills.length} skills, ${pack.agents.length} agents`
      });
    }
    for (const [id, ext] of Object.entries(registry.extensions || {})) {
      choices.push({
        label: `Extension: ${ext.name} (${id})`,
        value: id,
        hint: `Platform: ${ext.platform}`
      });
    }
    const chosen = await select({
      message: 'Which pack or extension would you like to add?',
      options: choices
    });
    if (isCancel(chosen)) return;
    target = chosen;
  }

  const resolved = resolvePackOrExtension(target);
  if (!resolved) {
    console.error(pc.red(`❌ Error: Unknown pack or extension '${target}'. Run 'ami list' to view available items.`));
    process.exit(1);
  }

  const { version: currentVersion } = getPackageInfo();

  if (resolved.type === 'extension' && resolved.id === 'claude-mods') {
    console.log(pc.blue(`\nInstalling Claude Code runtime extension '${resolved.id}'...`));
    try {
      const result = installClaudeMods(claudeDir);
      console.log(pc.green(`✅ Successfully installed ${result.installedMods.length} Claude Code mods (v${result.version}) to ${result.targetDir}:`));
      console.log(pc.cyan(`   ${result.installedMods.join(', ')}`));
      if (result.settingsUpdated) {
        console.log(pc.green('   Registered CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json.'));
      } else if (result.settingsReason === 'invalid-json') {
        console.log(pc.yellow('   ⚠️ Could not register CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json (invalid JSON).'));
      }
    } catch (e) {
      console.error(pc.red(`❌ Failed to install extension ${resolved.id}: ${e.message}`));
      process.exit(1);
    }
    return;
  }

  if (resolved.type === 'pack') {
    const packId = resolved.id;
    console.log(pc.blue(`\nAdding Domain Pack '${packId}' (${resolved.data.name}) across installed assistants...`));
    const packCapabilities = getAllPackCapabilities([packId]);
    let addedCount = 0;

    // Claude Code
    if (wants('claude') && fs.existsSync(claudeDir) && hasAmigaItems(claudeDir)) {
      const claudeCopyOptions = { claudeSkillsDir: path.join(claudeDir, 'skills') };
      for (const skill of packCapabilities.skills) {
        const src = path.join(sourceSkillsDir, skill);
        const dest = path.join(claudeDir, 'skills', skill);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'claude', claudeCopyOptions);
      }
      for (const agent of packCapabilities.agents) {
        const src = path.join(sourceAgentsDir, `${agent}.md`);
        const dest = path.join(claudeDir, 'agents', `${agent}.md`);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'claude', claudeCopyOptions);
      }
      updatePackReceipt(claudeDir, packId, 'add', receiptFileEntries(packCapabilities, '.md'));
      console.log(pc.green('  ✅ Configured for Claude Code.'));
      warnPackGaps('claude');
      addedCount++;
    }

    // Antigravity
    if (wants('antigravity') && fs.existsSync(geminiDir) && hasAmigaItems(geminiDir)) {
      const pluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
      for (const skill of packCapabilities.skills) {
        const src = path.join(sourceSkillsDir, skill);
        const dest = path.join(pluginDir, 'skills', skill);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'antigravity');
      }
      for (const agent of packCapabilities.agents) {
        const src = path.join(sourceAgentsDir, `${agent}.md`);
        const dest = path.join(pluginDir, 'agents', `${agent}.md`);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'antigravity');
      }
      updatePackReceipt(geminiDir, packId, 'add', receiptFileEntries(packCapabilities, '.md'));
      console.log(pc.green('  ✅ Configured for Antigravity plugin bundle.'));
      warnPackGaps('antigravity');
      addedCount++;
    }

    // Codex
    if (wants('codex') && fs.existsSync(codexDir) && hasAmigaItems(codexDir)) {
      for (const skill of packCapabilities.skills) {
        const src = path.join(sourceCodexSkillsDir, skill);
        const dest = path.join(codexUserSkillsDir, skill);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'codex', { codexUserSkillsDir });
      }
      for (const agent of packCapabilities.agents) {
        const src = path.join(sourceCodexAgentsDir, `${agent}.toml`);
        const dest = path.join(codexDir, 'agents', `${agent}.toml`);
        if (fs.existsSync(src)) copyRecursiveSync(src, dest, 'codex', { codexUserSkillsDir });
      }
      updatePackReceipt(codexDir, packId, 'add', receiptFileEntries(packCapabilities, '.toml'));
      console.log(pc.green('  ✅ Configured for OpenAI Codex.'));
      warnPackGaps('codex');
      addedCount++;
    }

    if (addedCount === 0) {
      console.log(pc.yellow("⚠️ No active AI assistants found. Run 'ami install' first."));
    } else {
      console.log(pc.green(`\n✨ Domain Pack '${packId}' successfully activated.`));
    }
  }
}

async function runRemove(target, options = {}) {
  const wants = assistantFilter(options.assistants);
  const registry = loadRegistry();

  if (!target) {
    const choices = [];
    for (const [id, pack] of Object.entries(registry.packs || {})) {
      if (id === 'essential') continue; // cannot remove essential
      choices.push({
        label: `Pack: ${pack.name} (${id})`,
        value: id,
        hint: `${pack.skills.length} skills, ${pack.agents.length} agents`
      });
    }
    for (const [id, ext] of Object.entries(registry.extensions || {})) {
      choices.push({
        label: `Extension: ${ext.name} (${id})`,
        value: id,
        hint: `Platform: ${ext.platform}`
      });
    }
    if (choices.length === 0) {
      console.log(pc.yellow('ℹ️ No removable optional packs or extensions available.'));
      return;
    }
    const chosen = await select({
      message: 'Which pack or extension would you like to remove?',
      options: choices
    });
    if (isCancel(chosen)) return;
    target = chosen;
  }

  const resolved = resolvePackOrExtension(target);
  if (!resolved) {
    console.error(pc.red(`❌ Error: Unknown pack or extension '${target}'. Run 'ami list' to view available items.`));
    process.exit(1);
  }

  if (resolved.type === 'pack' && resolved.id === 'essential') {
    console.error(pc.red("❌ Error: Cannot remove 'essential' pack. Use 'ami uninstall' to remove Amiga IA completely."));
    process.exit(1);
  }

  if (resolved.type === 'extension' && resolved.id === 'claude-mods') {
    console.log(pc.blue(`\nRemoving Claude Code runtime extension '${resolved.id}'...`));
    const result = removeClaudeMods(claudeDir);
    console.log(pc.green(`✅ Removed ${result.removedCount} mod(s) from ~/.claude/mods/.`));
    if (result.settingsUpdated) {
      console.log(pc.green('   Cleaned CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json.'));
    }
    return;
  }

  if (resolved.type === 'pack') {
    const packId = resolved.id;
    console.log(pc.blue(`\nRemoving Domain Pack '${packId}' across installed assistants...`));
    const packCapabilities = getAllPackCapabilities([packId]);

    // Claude
    if (wants('claude') && fs.existsSync(claudeDir) && hasAmigaItems(claudeDir)) {
      for (const skill of packCapabilities.skills) {
        const dest = path.join(claudeDir, 'skills', skill);
        if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      }
      for (const agent of packCapabilities.agents) {
        const dest = path.join(claudeDir, 'agents', `${agent}.md`);
        if (fs.existsSync(dest)) fs.unlinkSync(dest);
      }
      updatePackReceipt(claudeDir, packId, 'remove', receiptFileEntries(packCapabilities, '.md'));
      console.log(pc.green('  ✅ Cleaned from Claude Code.'));
      warnPackGaps('claude');
    }

    // Antigravity
    if (wants('antigravity') && fs.existsSync(geminiDir) && hasAmigaItems(geminiDir)) {
      const pluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
      for (const skill of packCapabilities.skills) {
        const dest = path.join(pluginDir, 'skills', skill);
        if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      }
      for (const agent of packCapabilities.agents) {
        const dest = path.join(pluginDir, 'agents', `${agent}.md`);
        if (fs.existsSync(dest)) fs.unlinkSync(dest);
      }
      updatePackReceipt(geminiDir, packId, 'remove', receiptFileEntries(packCapabilities, '.md'));
      console.log(pc.green('  ✅ Cleaned from Antigravity plugin bundle.'));
      warnPackGaps('antigravity');
    }

    // Codex
    if (wants('codex') && fs.existsSync(codexDir) && hasAmigaItems(codexDir)) {
      for (const skill of packCapabilities.skills) {
        const dest = path.join(codexUserSkillsDir, skill);
        if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      }
      for (const agent of packCapabilities.agents) {
        const dest = path.join(codexDir, 'agents', `${agent}.toml`);
        if (fs.existsSync(dest)) fs.unlinkSync(dest);
      }
      updatePackReceipt(codexDir, packId, 'remove', receiptFileEntries(packCapabilities, '.toml'));
      console.log(pc.green('  ✅ Cleaned from OpenAI Codex.'));
      warnPackGaps('codex');
    }

    console.log(pc.green(`\n✨ Domain Pack '${packId}' successfully removed.`));
  }
}

async function showPrimaryMenu() {
  const { version: currentVersion } = getPackageInfo();
  console.log(pc.cyan('======================================================'));
  console.log(pc.bold(pc.white(` 🌟 Welcome to Amiga IA Setup Wizard (ami) [v${currentVersion}]`)));
  console.log(pc.cyan('======================================================'));
  console.log('This wizard will manage the Amiga IA Universal Agent Skills');
  console.log('for your local AI environments.\n');

  const action = await select({
    message: 'What would you like to do?',
    options: [
      { label: 'Install / Configure Assistants & Packs', value: 'install' },
      { label: 'List Available Packs & Status (ami list)', value: 'list' },
      { label: 'Add a Domain Pack or Extension (ami add)', value: 'add' },
      { label: 'Remove a Domain Pack or Extension (ami remove)', value: 'remove' },
      { label: 'Run Amiga Doctor (Diagnostics)', value: 'doctor' },
      { label: 'Uninstall Amiga IA', value: 'uninstall' },
      { label: 'Exit', value: 'exit' }
    ]
  });
  if (isCancel(action)) process.exit(0);

  if (action === 'install') {
    await runInstall();
  } else if (action === 'list') {
    await runList();
  } else if (action === 'add') {
    await runAdd();
  } else if (action === 'remove') {
    await runRemove();
  } else if (action === 'doctor') {
    await runDoctor();
  } else if (action === 'uninstall') {
    await runUninstall();
  } else {
    console.log(pc.gray('Exiting Setup Wizard.'));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const arg = args[0] ? args[0].toLowerCase() : '';
  const param = args[1] ? args[1].toLowerCase() : '';

  if (arg === 'doctor' || arg === '--doctor') {
    await runDoctor();
  } else if (arg === 'install' || arg === 'i') {
    const installOpts = parseInstallArgs(args.slice(1));
    await runInstall(installOpts);
  } else if (arg.startsWith('-')) {
    const installOpts = parseInstallArgs(args);
    await runInstall(installOpts);
  } else if (arg === 'list' || arg === 'ls') {
    await runList();
  } else if (arg === 'add') {
    await runAdd(param, parseInstallArgs(args.slice(2)));
  } else if (arg === 'remove' || arg === 'rm') {
    await runRemove(param, parseInstallArgs(args.slice(2)));
  } else if (arg === 'uninstall' || arg === 'u') {
    await runUninstall();
  } else {
    await showPrimaryMenu();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(pc.red('An error occurred:'), err);
    process.exit(1);
  });
} else {
  module.exports = {
    ASSISTANT_PROMPT_OPTIONS,
    DEFAULT_ASSISTANT_CHOICES,
    getPackPromptOptions,
    parseInstallArgs,
    runInstall,
    runAdd,
    runRemove,
    runList
  };
}
