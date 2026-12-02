const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Extract mergeSettings logic from setup.js for unit testing
const setupCode = fs.readFileSync(path.join(__dirname, '../bin/setup.js'), 'utf8');
const mergeSettingsFunc = new Function('fs', 'path', 'targetPath', 'sourcePath', 'options', `
  ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('async function main'))}
  return mergeSettings(targetPath, sourcePath, options);
`);
const installNodeHooksFunc = new Function('fs', 'path', '__dirname', 'targetDir', 'settingsPath', 'options', `
  ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('function isNewerVersion'))}
  return installNodeHooks(targetDir, settingsPath, options);
`);
const installPwshHooksFunc = new Function('fs', 'path', '__dirname', 'targetDir', 'settingsPath', 'options', `
  ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('function isNewerVersion'))}
  return installPwshHooks(targetDir, settingsPath, options);
`);
const installBashHooksFunc = new Function('fs', 'path', '__dirname', 'targetDir', 'settingsPath', 'options', `
  ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('function isNewerVersion'))}
  return installBashHooks(targetDir, settingsPath, options);
`);
const isNewerVersionFunc = new Function('current', 'latest', `
  ${setupCode.slice(setupCode.indexOf('function isNewerVersion'), setupCode.indexOf('function getLatestNpmVersion'))}
  return isNewerVersion(current, latest);
`);
const saveVersionManifestRaw = new Function('fs', 'path', 'targetDir', 'version', 'loadRegistry', `
  ${setupCode.slice(setupCode.indexOf('function saveVersionManifest'), setupCode.indexOf('async function runDoctor'))}
  return saveVersionManifest(targetDir, version);
`);
const { loadRegistry } = require('../src/core/registry');
const saveVersionManifestFunc = (fsArg, pathArg, targetDir, version) =>
  saveVersionManifestRaw(fsArg, pathArg, targetDir, version, loadRegistry);
const getInstalledEnvironmentStatusFunc = new Function('fs', 'path', 'targetDir', `
  ${setupCode.slice(setupCode.indexOf('function saveVersionManifest'), setupCode.indexOf('async function runDoctor'))}
  return getInstalledEnvironmentStatus(targetDir);
`);
const removeAmigaHooksFunc = new Function('fs', 'path', 'targetPath', `
  ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('function mergeSettings'))}
  ${setupCode.slice(setupCode.indexOf('function removeAmigaHooks'), setupCode.indexOf('function installNodeHooks'))}
  return removeAmigaHooks(targetPath);
`);

const { translateFrontmatter } = require('../adapters/capability_translator');

const copyRecursiveSyncFunc = (fs, path, src, dest, targetEnv, options = {}) => {
  const fn = new Function('fs', 'path', 'src', 'dest', 'targetEnv', 'options', 'translateFrontmatter', `
    ${setupCode.slice(setupCode.indexOf('function copyRecursiveSync'), setupCode.indexOf('function cleanOrphanedFiles'))}
    return copyRecursiveSync(src, dest, targetEnv, options);
  `);
  return fn(fs, path, src, dest, targetEnv, options, translateFrontmatter);
};

describe('Amiga IA setup.js mergeSettings tests', () => {

  test('should abort and return false on invalid JSON target without modifying the file', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');
    const sourceHooksPath = path.resolve('hooks.json');
    const invalidJson = '{ invalid json content ...';

    fs.writeFileSync(testSettingsPath, invalidJson);

    const result = mergeSettingsFunc(fs, path, testSettingsPath, sourceHooksPath);
    
    assert.strictEqual(result, false);
    assert.strictEqual(fs.readFileSync(testSettingsPath, 'utf8'), invalidJson);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should purge legacy duplicate hooks, preserve user precheck.ps1, and add exit 0 non-blocking hooks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');
    const sourceHooksPath = path.resolve('hooks.json');

    const mockSettingsWithDuplicates = {
      "model": "opus[1m]",
      "hooks": {
        "PreToolUse": [
          {
            "matcher": "Bash",
            "hooks": [
              { "type": "command", "shell": "bash", "command": "cmd=$(echo $CLAUDE_TOOL_ARGS); commit-assistant" }
            ]
          },
          {
            "matcher": "Bash|PowerShell",
            "hooks": [
              { "type": "command", "command": "powershell -NoProfile -File \"C:\\Users\\testuser\\.claude\\hooks\\precheck.ps1\"" }
            ]
          },
          {
            "matcher": "Bash",
            "hooks": [
              { "type": "command", "shell": "bash", "command": "cmd=$(echo $CLAUDE_TOOL_ARGS); push-assistant" }
            ]
          }
        ]
      }
    };

    fs.writeFileSync(testSettingsPath, JSON.stringify(mockSettingsWithDuplicates, null, 2));

    const result = mergeSettingsFunc(fs, path, testSettingsPath, sourceHooksPath);

    assert.strictEqual(result, true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));

    // Check model preserved
    assert.strictEqual(updatedData.model, 'opus[1m]');

    // Check precheck.ps1 preserved
    const customHookPreserved = updatedData.hooks.PreToolUse.some(h => 
      h.hooks && h.hooks[0]?.command.includes('precheck.ps1')
    );
    assert.strictEqual(customHookPreserved, true);

    // Check dead hooks purged
    const deadHookRemoved = !JSON.stringify(updatedData).includes('CLAUDE_TOOL_ARGS');
    assert.strictEqual(deadHookRemoved, true);

    // Check all hooks are non-blocking exit 0
    const noExit2 = !JSON.stringify(updatedData).includes('exit 2');
    assert.strictEqual(noExit2, true);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should not include SessionStart hook when merging settings from source hooks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');
    const sourceHooksPath = path.resolve('hooks.json');

    fs.writeFileSync(testSettingsPath, '{}');

    const result = mergeSettingsFunc(fs, path, testSettingsPath, sourceHooksPath);
    assert.strictEqual(result, true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updatedData.hooks.SessionStart, undefined);
    assert.notStrictEqual(updatedData.hooks.PreToolUse, undefined);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should purge legacy Amiga SessionStart hooks while preserving user custom SessionStart hooks', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');
    const sourceHooksPath = path.resolve('hooks.json');

    const mockSettingsWithCustomSession = {
      "hooks": {
        "SessionStart": [
          {
            "hooks": [
              { "type": "command", "command": "node my-custom-tracker.js" }
            ]
          },
          {
            "hooks": [
              { "type": "command", "shell": "bash", "command": "if [ -d 'docs/coding-sessions' ]; then echo test; fi" }
            ]
          }
        ]
      }
    };

    fs.writeFileSync(testSettingsPath, JSON.stringify(mockSettingsWithCustomSession, null, 2));

    const result = mergeSettingsFunc(fs, path, testSettingsPath, sourceHooksPath);
    assert.strictEqual(result, true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updatedData.hooks.SessionStart.length, 1);
    assert.strictEqual(updatedData.hooks.SessionStart[0].hooks[0].command, 'node my-custom-tracker.js');
    assert.notStrictEqual(updatedData.hooks.PreToolUse, undefined);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js orphan cleanup ownership tests', () => {

  const cleanOrphanedFilesFunc = new Function('fs', 'path', 'src', 'dest', 'isRoot', 'ownedNames', `
    ${setupCode.slice(setupCode.indexOf('function cleanOrphanedFiles'), setupCode.indexOf('function deleteMatchingFiles'))}
    return cleanOrphanedFiles(src, dest, isRoot, ownedNames);
  `);

  test('removes owned ami- orphans and keeps unowned ones', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-orphans-'));
    const src = path.join(tmpDir, 'src');
    const dest = path.join(tmpDir, 'dest');
    fs.mkdirSync(path.join(src, 'ami-current'), { recursive: true });
    for (const name of ['ami-current', 'ami-retired', 'ami-user-own', 'personal']) {
      fs.mkdirSync(path.join(dest, name), { recursive: true });
    }

    cleanOrphanedFilesFunc(fs, path, src, dest, true, new Set(['ami-current', 'ami-retired']));

    assert.deepStrictEqual(fs.readdirSync(dest).sort(), ['ami-current', 'ami-user-own', 'personal']);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js hook ownership tests', () => {

  const writeSettings = (data) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-ownership-test-'));
    const settingsPath = path.join(tmpDir, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2));
    return { tmpDir, settingsPath };
  };

  test('removes only Amiga entries from a matcher group shared with user hooks', () => {
    const { tmpDir, settingsPath } = writeSettings({
      hooks: {
        PreToolUse: [{
          matcher: 'Bash',
          hooks: [
            { type: 'command', command: 'node "C:/' + 'Users/someone/.claude/hooks/ami-pre-tool-use.js"' },
            { type: 'command', command: 'node my-guard.js' }
          ]
        }]
      }
    });

    assert.strictEqual(removeAmigaHooksFunc(fs, path, settingsPath), true);
    const data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.deepStrictEqual(data.hooks.PreToolUse[0].hooks, [{ type: 'command', command: 'node my-guard.js' }]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('keeps user hooks that only share generic words with legacy Amiga hooks', () => {
    const userHooks = {
      hooks: {
        PostToolUse: [
          { matcher: 'Edit', hooks: [{ type: 'command', command: 'grep -E "debugger|TODO|FIXME" "$FILE"' }] },
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo $CLAUDE_TOOL_ARGS >> audit.log' }] },
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'pwsh -File my-ami-hooks-helper.ps1' }] }
        ]
      }
    };
    const { tmpDir, settingsPath } = writeSettings(userHooks);

    assert.strictEqual(removeAmigaHooksFunc(fs, path, settingsPath), false);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), userHooks);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('removes flat legacy entries written by the first installers', () => {
    // Shape and text written by the earliest npm installer.
    const legacy = {
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', command: "if echo \"$CLAUDE_TOOL_ARGS\" | grep -qE 'git[[:space:]]+commit'; then echo 'Commit formatting required. Run commit-assistant first.'; exit 2; fi" },
          { matcher: 'Bash', command: "if echo \"$CLAUDE_TOOL_ARGS\" | grep -qE 'git[[:space:]]+push'; then echo 'Pre-push validation required. Run push-assistant agent first.'; exit 2; fi" },
          { matcher: 'Bash', command: "if echo \"$CLAUDE_TOOL_ARGS\" | grep -qE 'gh[[:space:]]+pr[[:space:]]+create'; then echo 'Code review required. Run pr-publisher agent first.'; exit 2; fi" },
          { matcher: 'Bash', command: 'node my-flat-guard.js' }
        ]
      }
    };
    const { tmpDir, settingsPath } = writeSettings(legacy);

    assert.strictEqual(removeAmigaHooksFunc(fs, path, settingsPath), true);
    const data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.deepStrictEqual(data.hooks.PreToolUse, [{ matcher: 'Bash', command: 'node my-flat-guard.js' }]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('writes through a symlinked settings.json instead of replacing the link', (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-symlink-test-'));
    const realPath = path.join(tmpDir, 'dotfiles-settings.json');
    const linkPath = path.join(tmpDir, 'settings.json');
    fs.writeFileSync(realPath, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node C:/x/ami-pre-tool-use.js' }] }] } }));
    try {
      fs.symlinkSync(realPath, linkPath, 'file');
    } catch (err) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      t.skip(`cannot create symlinks here: ${err.code}`);
      return;
    }

    assert.strictEqual(removeAmigaHooksFunc(fs, path, linkPath), true);
    assert.ok(fs.lstatSync(linkPath).isSymbolicLink(), 'settings.json must remain a symlink');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(realPath, 'utf8')), {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('recognizes exec-form Amiga entries by their args', () => {
    const { tmpDir, settingsPath } = writeSettings({
      hooks: {
        PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'pwsh', args: ['-File', 'C:/x/.claude/hooks/ami-hooks.ps1', '-Event', 'PreToolUse'] }] }]
      }
    });

    assert.strictEqual(removeAmigaHooksFunc(fs, path, settingsPath), true);
    assert.strictEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).hooks, undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js doctor update detection tests', () => {

  test('should detect when latest version on NPM is newer than current installed version', () => {
    assert.strictEqual(isNewerVersionFunc('3.0.0', '3.1.0'), true);
    assert.strictEqual(isNewerVersionFunc('3.0.0', '4.0.0'), true);
    assert.strictEqual(isNewerVersionFunc('2.9.9', '3.0.0'), true);
    assert.strictEqual(isNewerVersionFunc('0.0.1', '0.0.2'), true);
  });

  test('should return false when current version matches or exceeds latest version on NPM', () => {
    assert.strictEqual(isNewerVersionFunc('3.0.0', '3.0.0'), false);
    assert.strictEqual(isNewerVersionFunc('3.1.0', '3.0.0'), false);
    assert.strictEqual(isNewerVersionFunc('3.0.0-beta.1', '3.0.0'), false);
    assert.strictEqual(isNewerVersionFunc('unknown', '3.0.0'), false);
    assert.strictEqual(isNewerVersionFunc('3.0.0', null), false);
  });

});

describe('Amiga IA setup.js installNodeHooks universal tests', () => {

  test('should install universal Node.js hook scripts and configure relative paths for Antigravity', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-universal-gemini-test-'));
    const testSettingsPath = path.join(tmpDir, 'hooks.json');

    const result = installNodeHooksFunc(fs, path, __dirname, tmpDir, testSettingsPath, { targetEnv: 'antigravity' });

    assert.strictEqual(result, true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-pre-tool-use.js')), true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-post-tool-use.js')), true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updatedData.hooks.PreToolUse[0].matcher, 'Bash|PowerShell|run_command');
    assert.strictEqual(updatedData.hooks.PreToolUse[0].hooks[0].command, 'node ./hooks/ami-pre-tool-use.js');
    assert.strictEqual(updatedData.hooks.PostToolUse[0].matcher, 'Edit|Write|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content');
    assert.strictEqual(updatedData.hooks.PostToolUse[0].hooks[0].command, 'node ./hooks/ami-post-tool-use.js');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should install universal Node.js hook scripts and configure absolute paths for Claude Code', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-universal-claude-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');

    const result = installNodeHooksFunc(fs, path, __dirname, tmpDir, testSettingsPath, { targetEnv: 'claude' });

    assert.strictEqual(result, true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-pre-tool-use.js')), true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-post-tool-use.js')), true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    const entry = updatedData.hooks.PreToolUse[0].hooks[0];
    assert.strictEqual(updatedData.hooks.PreToolUse[0].matcher, 'Bash|PowerShell');
    assert.strictEqual(updatedData.hooks.PostToolUse[0].matcher, 'Edit|MultiEdit|Write|NotebookEdit');
    assert.strictEqual(entry.command, 'node');
    assert.ok(entry.args[0].endsWith('/hooks/ami-pre-tool-use.js'));
    assert.ok(path.isAbsolute(entry.args[0]));
    assert.deepStrictEqual(entry.args.slice(1), ['--platform', 'claude']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js installPwshHooks tests', () => {

  test('should install external PowerShell hook script and configure matchers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-pwsh-test-'));
    const testSettingsPath = path.join(tmpDir, 'hooks-pwsh.json');

    const result = installPwshHooksFunc(fs, path, __dirname, tmpDir, testSettingsPath);

    assert.strictEqual(result, true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-hooks.ps1')), true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updatedData.hooks.PreToolUse[0].matcher, 'Bash|PowerShell');
    assert.strictEqual(updatedData.hooks.PostToolUse[0].matcher, 'Edit|MultiEdit|Write|NotebookEdit');
    // Exec form: Claude Code's `shell` field only accepts bash/powershell, so it must not be set.
    const entry = updatedData.hooks.PreToolUse[0].hooks[0];
    assert.strictEqual(entry.command, 'pwsh');
    assert.strictEqual(entry.shell, undefined);
    assert.deepStrictEqual(entry.args.slice(-4), ['-Event', 'PreToolUse', '-Platform', 'claude']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js installBashHooks tests', () => {

  test('should install external Bash hook script and configure matchers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-bash-test-'));
    const testSettingsPath = path.join(tmpDir, 'hooks-bash.json');

    const result = installBashHooksFunc(fs, path, __dirname, tmpDir, testSettingsPath);

    assert.strictEqual(result, true);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, 'hooks', 'ami-hooks.sh')), true);

    const updatedData = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updatedData.hooks.PreToolUse[0].matcher, 'Bash|PowerShell');
    assert.strictEqual(updatedData.hooks.PostToolUse[0].matcher, 'Edit|MultiEdit|Write|NotebookEdit');
    assert.ok(updatedData.hooks.PreToolUse[0].hooks[0].command.endsWith('-e PreToolUse --platform claude'));

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js version manifest and environment tracking tests', () => {

  test('should accurately report status for uninstalled environment', () => {
    const tmpDir = path.join(os.tmpdir(), 'amiga-non-existent-env');
    const status = getInstalledEnvironmentStatusFunc(fs, path, tmpDir);
    assert.strictEqual(status.installed, false);
    assert.strictEqual(status.status, 'Not configured / Not installed');
  });

  test('should detect legacy/untracked installation when skills exist without version manifest', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-legacy-env-'));
    fs.mkdirSync(path.join(tmpDir, 'skills', 'ami-test-skill'), { recursive: true });

    const status = getInstalledEnvironmentStatusFunc(fs, path, tmpDir);
    assert.strictEqual(status.installed, true);
    assert.strictEqual(status.version, 'untracked');
    assert.strictEqual(status.status, 'Legacy / Untracked (installed without version manifest)');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should save and correctly detect installed version manifest in local environment', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-modern-env-'));
    fs.mkdirSync(path.join(tmpDir, 'skills', 'ami-test-skill'), { recursive: true });

    saveVersionManifestFunc(fs, path, tmpDir, '3.3.0');

    const status = getInstalledEnvironmentStatusFunc(fs, path, tmpDir);
    assert.strictEqual(status.installed, true);
    assert.strictEqual(status.version, '3.3.0');
    assert.strictEqual(status.status, 'v3.3.0');
    assert.ok(status.installedAt !== undefined);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should report uninstalled when skills folder is empty or only contains non-Amiga files (even if manifest exists)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-empty-env-'));
    fs.mkdirSync(path.join(tmpDir, 'skills', 'custom-non-ami-skill'), { recursive: true });
    saveVersionManifestFunc(fs, path, tmpDir, '3.3.0');

    const status = getInstalledEnvironmentStatusFunc(fs, path, tmpDir);
    assert.strictEqual(status.installed, false);
    assert.strictEqual(status.status, 'Not configured / Not installed');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should programmatically remove Amiga IA hooks from settings.json during uninstall', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-hook-remove-test-'));
    const testSettingsPath = path.join(tmpDir, 'settings.json');
    const mockSettings = {
      "model": "opus[1m]",
      "hooks": {
        "PreToolUse": [
          {
            "matcher": "Bash",
            "hooks": [
              { "type": "command", "command": "node C:\\\\users\\\\test\\\\hooks\\\\ami-pre-tool-use.js" }
            ]
          },
          {
            "matcher": "Bash",
            "hooks": [
              { "type": "command", "command": "node my-custom-hook.js" }
            ]
          }
        ],
        "PostToolUse": [
          {
            "matcher": "Edit",
            "hooks": [
              { "type": "command", "command": "node C:\\\\users\\\\test\\\\hooks\\\\ami-post-tool-use.js" }
            ]
          }
        ]
      }
    };
    fs.writeFileSync(testSettingsPath, JSON.stringify(mockSettings, null, 2));

    const result = removeAmigaHooksFunc(fs, path, testSettingsPath);
    assert.strictEqual(result, true);

    const updated = JSON.parse(fs.readFileSync(testSettingsPath, 'utf8'));
    assert.strictEqual(updated.model, 'opus[1m]');
    assert.strictEqual(updated.hooks.PreToolUse.length, 1);
    assert.strictEqual(updated.hooks.PreToolUse[0].hooks[0].command, 'node my-custom-hook.js');
    assert.strictEqual(updated.hooks.PostToolUse, undefined);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js copyRecursiveSync tests', () => {

  test('should resolve Codex skill path placeholders to the installed absolute directory without changing other files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-codex-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    const codexSkillsDir = path.join(tmpDir, 'user', '.agents', 'skills');
    fs.mkdirSync(srcDir, { recursive: true });
    const toml = 'developer_instructions = "Read __AMIGA_CODEX_SKILLS_DIR__/ami-review/SKILL.md"\n';
    fs.writeFileSync(path.join(srcDir, 'ami-review.toml'), toml);
    fs.writeFileSync(path.join(srcDir, 'ami-reference.md'), 'skills/ami-review/SKILL.md');

    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'codex', { codexUserSkillsDir: codexSkillsDir });

    const installedToml = fs.readFileSync(path.join(destDir, 'ami-review.toml'), 'utf8');
    assert.ok(installedToml.includes(JSON.stringify(codexSkillsDir).slice(1, -1)));
    assert.ok(!installedToml.includes('__AMIGA_CODEX_SKILLS_DIR__'));
    assert.strictEqual(fs.readFileSync(path.join(destDir, 'ami-reference.md'), 'utf8'), 'skills/ami-review/SKILL.md');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should safely resolve Codex skill paths containing regex replacement characters like dollar signs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-codex-dollar-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    const codexSkillsDir = path.join(tmpDir, '$special_user', '.agents', 'skills');
    fs.mkdirSync(srcDir, { recursive: true });
    const toml = 'developer_instructions = "Read __AMIGA_CODEX_SKILLS_DIR__/ami-review/SKILL.md"\n';
    fs.writeFileSync(path.join(srcDir, 'ami-review.toml'), toml);

    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'codex', { codexUserSkillsDir: codexSkillsDir });

    const installedToml = fs.readFileSync(path.join(destDir, 'ami-review.toml'), 'utf8');
    assert.ok(installedToml.includes(JSON.stringify(codexSkillsDir).slice(1, -1)));
    assert.ok(!installedToml.includes('__AMIGA_CODEX_SKILLS_DIR__'));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should replace .gemini/agents/ with .claude/agents/ in markdown files when targetEnv is claude', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(srcDir, { recursive: true });
    
    const testMdPath = path.join(srcDir, 'test-agent.md');
    fs.writeFileSync(testMdPath, 'Local workspace agents can be found in .gemini/agents/ folder.');
    
    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'claude');
    
    const copiedContent = fs.readFileSync(path.join(destDir, 'test-agent.md'), 'utf8');
    assert.strictEqual(copiedContent, 'Local workspace agents can be found in .claude/agents/ folder.');
    
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should NOT replace .gemini/agents/ in markdown files when targetEnv is antigravity', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-2-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(srcDir, { recursive: true });
    
    const testMdPath = path.join(srcDir, 'test-agent.md');
    fs.writeFileSync(testMdPath, 'Local workspace agents can be found in .gemini/agents/ folder.');
    
    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'antigravity');
    
    const copiedContent = fs.readFileSync(path.join(destDir, 'test-agent.md'), 'utf8');
    assert.strictEqual(copiedContent, 'Local workspace agents can be found in .gemini/agents/ folder.');
    
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should translate allowed-tools to Claude Code format when targetEnv is claude', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-claude-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(srcDir, { recursive: true });

    const testMdPath = path.join(srcDir, 'ami-doc-architect.md');
    fs.writeFileSync(testMdPath, '---\nname: ami-doc-architect\ndescription: Docs orchestrator.\nallowed-tools: write_to_file, replace_file_content, run_command, view_file\n---\n# Doc Architect');

    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'claude');

    const copiedContent = fs.readFileSync(path.join(destDir, 'ami-doc-architect.md'), 'utf8');
    assert.ok(copiedContent.includes('allowed-tools: Write, Edit, Bash, Read'));

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('should translate allowed-tools to Antigravity format when targetEnv is antigravity', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-copy-test-antigravity-'));
    const srcDir = path.join(tmpDir, 'src');
    const destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(srcDir, { recursive: true });

    const testMdPath = path.join(srcDir, 'ami-doc-architect.md');
    fs.writeFileSync(testMdPath, '---\nname: ami-doc-architect\ndescription: Docs orchestrator.\nallowed-tools: Write, Edit, Bash, Read\n---\n# Doc Architect');

    copyRecursiveSyncFunc(fs, path, srcDir, destDir, 'antigravity');

    const copiedContent = fs.readFileSync(path.join(destDir, 'ami-doc-architect.md'), 'utf8');
    assert.ok(copiedContent.includes('tools: [write_to_file, write_file, replace_file_content, multi_replace_file_content, edit_file, run_command, manage_task, view_file, read_file]'));

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

});

describe('Amiga IA setup.js structural integrity tests', () => {
  test('should define all required global path constants and target files must exist', () => {
    const setupContent = fs.readFileSync(path.join(__dirname, '../bin/setup.js'), 'utf8');
    assert.match(setupContent, /const\s+sourceSettingsPath\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/hooks\.json['"]\);/);
    assert.match(setupContent, /const\s+sourceSkillsDir\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/skills['"]\);/);
    assert.match(setupContent, /const\s+sourceAgentsDir\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/agents['"]\);/);
    assert.match(setupContent, /const\s+sourceRulesDir\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/rules['"]\);/);
    assert.match(setupContent, /const\s+sourceCodexSkillsDir\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/codex\/skills['"]\);/);
    assert.match(setupContent, /const\s+sourceCodexAgentsDir\s*=\s*path\.join\(__dirname,\s*['"]\.\.\/codex\/agents['"]\);/);
    assert.match(setupContent, /const\s+codexDir\s*=\s*path\.join\(homeDir,\s*['"]\.codex['"]\);/);
    assert.match(setupContent, /const\s+codexUserSkillsDir\s*=\s*path\.join\(homeDir,\s*['"]\.agents['"],\s*['"]skills['"]\);/);

    const hooksJsonPath = path.resolve(__dirname, '../hooks.json');
    assert.ok(fs.existsSync(hooksJsonPath), 'hooks.json must exist');
    assert.ok(fs.existsSync(path.resolve(__dirname, '../codex/skills')), 'codex/skills must exist');
    assert.ok(fs.existsSync(path.resolve(__dirname, '../codex/agents')), 'codex/agents must exist');
  });

  test('should inspect Claude, Antigravity, and Codex hooks in doctor without false positives on user hooks', () => {
    const setupContent = fs.readFileSync(path.join(__dirname, '../bin/setup.js'), 'utf8');
    assert.match(setupContent, /Checking Claude Code hooks configuration/);
    assert.match(setupContent, /Checking Antigravity hooks configuration/);
    assert.match(setupContent, /Checking Codex hooks configuration/);

    // Verify doctor checks for Amiga hook signatures before claiming Amiga hooks detected
    assert.match(setupContent, /const\s+hasAmigaHooks\s*=\s*hookCmds\.some/);
  });
});

describe('Codex agent manifest generation', () => {
  test('should convert skill references to Codex global paths and reject missing skills', () => {
    const { resolveCodexSkillReferences } = require('../scripts/build-manifests');
    const skills = new Set(['ami-audit-quality']);
    const resolved = resolveCodexSkillReferences('View the file `skills/ami-audit-quality/SKILL.md`.', skills, 'ami-test-agent.md');
    assert.strictEqual(resolved, 'View the file `__AMIGA_CODEX_SKILLS_DIR__/ami-audit-quality/SKILL.md`.');
    assert.throws(
      () => resolveCodexSkillReferences('Read `skills/ami-missing/SKILL.md`.', skills, 'ami-test-agent.md'),
      /references missing skill ami-missing/
    );
  });
});
