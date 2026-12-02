/**
 * @file tests/install_e2e.test.js
 * @description Comprehensive End-to-End Installation Test Suite for Tri-Ecosystem:
 * - Anthropic Claude Code
 * - Google Antigravity (Gemini)
 * - OpenAI Codex
 *
 * Simulates complete installation workflows in isolated temporary environments,
 * validating physical file tree structure, frontmatter translation, tool isolation,
 * lifecycle hook configuration, and skill cross-referencing.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Extract installation functions from setup.js
const setupPath = path.join(__dirname, '../bin/setup.js');
const setupCode = fs.readFileSync(setupPath, 'utf8');

const { translateFrontmatter } = require('../adapters/capability_translator');

const copyRecursiveSync = (src, dest, targetEnv, options = {}) => {
  const fn = new Function('fs', 'path', 'src', 'dest', 'targetEnv', 'options', 'translateFrontmatter', `
    ${setupCode.slice(setupCode.indexOf('function copyRecursiveSync'), setupCode.indexOf('function cleanOrphanedFiles'))}
    return copyRecursiveSync(src, dest, targetEnv, options);
  `);
  return fn(fs, path, src, dest, targetEnv, options, translateFrontmatter);
};

const mergeSettings = (targetPath, sourcePath, options = {}) => {
  const fn = new Function('fs', 'path', 'targetPath', 'sourcePath', 'options', `
    ${setupCode.slice(setupCode.indexOf('const AMIGA_HOOK_SIGNATURES'), setupCode.indexOf('function removeAmigaHooks'))}
    return mergeSettings(targetPath, sourcePath, options);
  `);
  return fn(fs, path, targetPath, sourcePath, options);
};

const installNodeHooks = (targetDir, settingsPath, options = {}) => {
  const fn = new Function('fs', 'path', '__dirname', 'mergeSettings', 'targetDir', 'settingsPath', 'options', `
    ${setupCode.slice(setupCode.indexOf('const CLAUDE_COMMAND_MATCHER'), setupCode.indexOf('function isAmigaHookEntry'))}
    ${setupCode.slice(setupCode.indexOf('function installNodeHooks'), setupCode.indexOf('function installCodexHooks'))}
    return installNodeHooks(targetDir, settingsPath, options);
  `);
  return fn(fs, path, path.join(__dirname, '..', 'bin'), mergeSettings, targetDir, settingsPath, options);
};

const mergeMarkdownBlock = (filePath, blockContent, blockId = 'AMIGA_IA_RULES') => {
  const fn = new Function('fs', 'path', 'os', 'filePath', 'blockContent', 'blockId', `
    ${setupCode.slice(setupCode.indexOf('function mergeMarkdownBlock'), setupCode.indexOf('function hasAmigaItems'))}
    return mergeMarkdownBlock(filePath, blockContent, blockId);
  `);
  return fn(fs, path, os, filePath, blockContent, blockId);
};

const installCodexHooks = (targetCodexDir) => {
  const fn = new Function('fs', 'path', '__dirname', 'mergeSettings', 'targetCodexDir', `
    ${setupCode.slice(setupCode.indexOf('function installCodexHooks'), setupCode.indexOf('function installPwshHooks'))}
    return installCodexHooks(targetCodexDir);
  `);
  return fn(fs, path, path.join(__dirname, '..', 'bin'), mergeSettings, targetCodexDir);
};

const FORBIDDEN_ANTIGRAVITY_TOOLS_IN_CLAUDE = [
  'write_to_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'edit_file',
  'view_file',
  'read_file',
  'grep_search',
  'find_by_name',
  'list_dir',
  'invoke_subagent',
  'ask_question',
  'run_command'
];

const FORBIDDEN_CLAUDE_TOOLS_IN_ANTIGRAVITY = [
  'Bash',
  'Read',
  'Write',
  'Edit',
  'Agent'
];

const READ_ONLY_CODEX_AGENTS = [
  'ami-adversarial-verifier.toml',
  'ami-change-validator.toml',
  'ami-expert-council.toml',
  'ami-pr-reviewer.toml',
  'ami-repo-auditor.toml'
];

const WRITE_ENABLED_CODEX_AGENTS = [
  'ami-cleanroom-arbiter.toml',
  'ami-cleanroom-builder.toml',
  'ami-cleanroom-tester.toml',
  'ami-data-scientist.toml',
  'ami-release-manager.toml',
  'ami-tech-lead.toml',
  'ami-ui-builder.toml'
];

/**
 * Recursively retrieves all files under a directory.
 */
function collectFilesRecursively(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Extracts allowed-tools value from YAML frontmatter in a markdown string.
 */
function extractAllowedTools(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return '';
  const allowedToolsMatch = match[1].match(/^(?:allowed-tools|tools):\s*(.*)$/m);
  return allowedToolsMatch ? allowedToolsMatch[1] : '';
}

describe('Tri-Ecosystem End-to-End Installation Test Suite', () => {
  const rootDir = path.resolve(__dirname, '..');
  const sourceSkillsDir = path.join(rootDir, 'skills');
  const sourceAgentsDir = path.join(rootDir, 'agents');
  const sourceRulesDir = path.join(rootDir, 'rules');
  const sourceCodexSkillsDir = path.join(rootDir, 'codex', 'skills');
  const sourceCodexAgentsDir = path.join(rootDir, 'codex', 'agents');

  describe('1. Anthropic Claude Code E2E Installation', () => {
    it('simulates full Claude Code installation and asserts tool isolation, clean paths, and hook configuration', () => {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-e2e-claude-'));
      const claudeDir = path.join(tmpHome, '.claude');
      const targetSkillsDir = path.join(claudeDir, 'skills');
      const targetAgentsDir = path.join(claudeDir, 'agents');

      // 1. Install skills and agents
      copyRecursiveSync(sourceSkillsDir, targetSkillsDir, 'claude');
      copyRecursiveSync(sourceAgentsDir, targetAgentsDir, 'claude');

      // 2. Install CLAUDE.md rules
      const claudeRuleContent = `## 🤖 Amiga IA Universal Directives\n- Workflow Orchestration.`;
      const claudeMdPath = path.join(claudeDir, 'CLAUDE.md');
      const rulesMerged = mergeMarkdownBlock(claudeMdPath, claudeRuleContent, 'AMIGA_IA_RULES');
      assert.strictEqual(rulesMerged, true, 'Claude Code rules merge must return true');

      // 3. Install Node.js hooks
      const claudeSettings = path.join(claudeDir, 'settings.json');
      const hooksMerged = installNodeHooks(claudeDir, claudeSettings, { targetEnv: 'claude' });
      assert.strictEqual(hooksMerged, true, 'Claude Code hooks merge must return true');

      // Assertions
      const installedSkills = collectFilesRecursively(targetSkillsDir);
      const installedAgents = collectFilesRecursively(targetAgentsDir);
      assert.ok(installedSkills.length >= 22, `Expected >= 22 installed skill files, got ${installedSkills.length}`);
      assert.strictEqual(installedAgents.length, 12, `Expected 12 installed agent files, got ${installedAgents.length}`);

      const allMarkdownFiles = [...installedSkills, ...installedAgents];
      for (const file of allMarkdownFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const allowedTools = extractAllowedTools(content);

        // Assert no Antigravity tools leaked into Claude allowed-tools
        for (const forbidden of FORBIDDEN_ANTIGRAVITY_TOOLS_IN_CLAUDE) {
          assert.strictEqual(
            allowedTools.includes(forbidden),
            false,
            `Claude installed file ${path.relative(claudeDir, file)} contains forbidden Antigravity tool "${forbidden}" in allowed-tools: "${allowedTools}"`
          );
        }

        // Assert zero leaked .gemini/agents/ references
        assert.strictEqual(
          content.includes('.gemini/agents/'),
          false,
          `Claude installed file ${path.relative(claudeDir, file)} contains unmigrated ".gemini/agents/" reference`
        );
      }

      // Assert Claude skills use 'allowed-tools:' and Claude subagents strictly use 'tools:' + 'model:'
      for (const skillFile of installedSkills.filter(f => path.basename(f) === 'SKILL.md')) {
        const fmMatch = fs.readFileSync(skillFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        assert.ok(fmMatch && /^allowed-tools:/m.test(fmMatch[1]), `Claude skill ${path.basename(path.dirname(skillFile))} must declare allowed-tools:`);
      }
      for (const agentFile of installedAgents) {
        const fmMatch = fs.readFileSync(agentFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        assert.ok(fmMatch, `Claude agent ${path.basename(agentFile)} must have YAML frontmatter`);
        assert.ok(/^tools:/m.test(fmMatch[1]), `Claude agent ${path.basename(agentFile)} must declare tools:`);
        assert.strictEqual(/^allowed-tools:/m.test(fmMatch[1]), false, `Claude agent ${path.basename(agentFile)} must NOT declare allowed-tools:`);
        assert.ok(/^model:\s*(?:sonnet|opus|haiku|inherit)/m.test(fmMatch[1]), `Claude agent ${path.basename(agentFile)} must declare a valid model:`);
      }

      // Assert CLAUDE.md rules block exists
      const claudeMdContent = fs.readFileSync(claudeMdPath, 'utf8');
      assert.ok(claudeMdContent.includes('AMIGA_IA_RULES_START:DO_NOT_EDIT'));
      assert.ok(claudeMdContent.includes('Amiga IA Universal Directives'));

      // Assert settings.json contains absolute hook script paths
      const settingsContent = JSON.parse(fs.readFileSync(claudeSettings, 'utf8'));
      assert.ok(settingsContent.hooks && settingsContent.hooks.PreToolUse);
      const preToolUseEntry = settingsContent.hooks.PreToolUse[0].hooks[0];
      // Exec form: no shell, absolute script path, explicit Claude output format.
      assert.strictEqual(preToolUseEntry.command, 'node');
      assert.strictEqual(preToolUseEntry.shell, undefined);
      assert.ok(path.isAbsolute(preToolUseEntry.args[0]), `Claude hook must use absolute script path: ${preToolUseEntry.args[0]}`);
      assert.ok(fs.existsSync(preToolUseEntry.args[0]), 'Claude hook script must exist at the configured path');
      assert.deepStrictEqual(preToolUseEntry.args.slice(1), ['--platform', 'claude']);
      assert.strictEqual(settingsContent.hooks.PostToolUse[0].matcher, 'Edit|MultiEdit|Write|NotebookEdit');

      fs.rmSync(tmpHome, { recursive: true, force: true });
    });

    it('rewrites repo-relative skill references to the installed Claude skills directory', () => {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-e2e-claude-refs-'));
      const targetSkillsDir = path.join(tmpHome, '.claude', 'skills');
      const targetAgentsDir = path.join(tmpHome, '.claude', 'agents');
      copyRecursiveSync(sourceSkillsDir, targetSkillsDir, 'claude', { claudeSkillsDir: targetSkillsDir });
      copyRecursiveSync(sourceAgentsDir, targetAgentsDir, 'claude', { claudeSkillsDir: targetSkillsDir });

      const base = targetSkillsDir.replace(/\\/g, '/');
      const referencePattern = /(?:^|[^\w.\/~-])skills\/ami-[a-z0-9-]+\/SKILL\.md/;
      let rewritten = 0;
      for (const file of [...collectFilesRecursively(targetSkillsDir), ...collectFilesRecursively(targetAgentsDir)]) {
        const content = fs.readFileSync(file, 'utf8');
        assert.ok(!referencePattern.test(content), `${path.basename(file)} still has a repo-relative skill reference`);
        for (const match of content.matchAll(new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/(ami-[a-z0-9-]+)/SKILL\\.md`, 'g'))) {
          assert.ok(fs.existsSync(path.join(targetSkillsDir, match[1], 'SKILL.md')), `${path.basename(file)} points at missing skill ${match[1]}`);
          rewritten++;
        }
      }
      assert.ok(rewritten > 0, 'expected at least one rewritten skill reference');

      fs.rmSync(tmpHome, { recursive: true, force: true });
    });
  });

  describe('2. Google Antigravity (Gemini) E2E Installation', () => {
    it('simulates full Antigravity installation and asserts tool isolation, rules synchronization, and relative hook paths', () => {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-e2e-antigravity-'));
      const geminiDir = path.join(tmpHome, '.gemini', 'config');
      const targetPluginDir = path.join(geminiDir, 'plugins', 'amiga-ia');
      const targetPluginSkillsDir = path.join(targetPluginDir, 'skills');
      const targetPluginAgentsDir = path.join(targetPluginDir, 'agents');
      const targetPluginAssetsDir = path.join(targetPluginDir, 'assets');
      const targetRulesDir = path.join(geminiDir, 'rules');

      // 1. Install plugin bundle (skills, agents, assets, readme, manifest)
      copyRecursiveSync(sourceSkillsDir, targetPluginSkillsDir, 'antigravity');
      copyRecursiveSync(sourceAgentsDir, targetPluginAgentsDir, 'antigravity');

      fs.mkdirSync(targetPluginAssetsDir, { recursive: true });
      fs.copyFileSync(path.join(__dirname, '../icon.png'), path.join(targetPluginAssetsDir, 'icon.png'));

      let readmeContent = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
      readmeContent = readmeContent.replace(/src=["']icon\.png["']/g, 'src="assets/icon.png"');
      fs.writeFileSync(path.join(targetPluginDir, 'README.md'), readmeContent);

      const pluginManifest = {
        name: 'amiga-ia',
        displayName: 'Amiga IA',
        version: '5.9.0',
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
      fs.writeFileSync(path.join(targetPluginDir, 'plugin.json'), JSON.stringify(pluginManifest, null, 2));

      // 2. Install rules
      copyRecursiveSync(sourceRulesDir, targetRulesDir, 'antigravity');

      // 3. Install Node.js hooks
      const geminiSettings = path.join(geminiDir, 'hooks.json');
      const hooksMerged = installNodeHooks(geminiDir, geminiSettings, { targetEnv: 'antigravity' });
      assert.strictEqual(hooksMerged, true, 'Antigravity hooks merge must return true');

      // Assertions
      const installedSkills = collectFilesRecursively(targetPluginSkillsDir);
      const installedAgents = collectFilesRecursively(targetPluginAgentsDir);
      const installedRules = collectFilesRecursively(targetRulesDir);

      assert.ok(installedSkills.length >= 22, `Expected >= 22 installed skill files, got ${installedSkills.length}`);
      assert.strictEqual(installedAgents.length, 12, `Expected 12 installed agent files, got ${installedAgents.length}`);
      assert.ok(fs.existsSync(path.join(targetPluginDir, 'plugin.json')), 'Expected plugin.json manifest in plugins/amiga-ia');
      assert.ok(fs.existsSync(path.join(targetPluginDir, 'README.md')), 'Expected README.md overview in plugins/amiga-ia');
      assert.ok(fs.existsSync(path.join(targetPluginAssetsDir, 'icon.png')), 'Expected icon.png logo in plugins/amiga-ia/assets');
      assert.ok(installedRules.length >= 1, `Expected installed rules, got ${installedRules.length}`);

      const parsedManifest = JSON.parse(fs.readFileSync(path.join(targetPluginDir, 'plugin.json'), 'utf8'));
      assert.strictEqual(parsedManifest.logo, 'assets/icon.png', 'Manifest must declare assets/icon.png logo');
      assert.strictEqual(parsedManifest.suggestedPrompts.length, 3, 'Manifest must declare 3 suggested prompts');
      assert.strictEqual(parsedManifest.author.name, 'Ana Catalina');
      assert.ok(parsedManifest.homepage && parsedManifest.repository);

      const allMarkdownFiles = [...installedSkills, ...installedAgents];
      for (const file of allMarkdownFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const allowedTools = extractAllowedTools(content);
        if (allowedTools) {
          assert.ok(
            allowedTools.trim().startsWith('[') && allowedTools.trim().endsWith(']'),
            `Antigravity installed file ${path.relative(geminiDir, file)} must format tools as a YAML flow sequence [...] to satisfy CustomAgentConfig unmarshaling, got: "${allowedTools}"`
          );
        }

        // Assert no Claude PascalCase tools in Antigravity allowed-tools
        for (const forbidden of FORBIDDEN_CLAUDE_TOOLS_IN_ANTIGRAVITY) {
          const regex = new RegExp(`\\b${forbidden}\\b`);
          assert.strictEqual(
            regex.test(allowedTools),
            false,
            `Antigravity installed file ${path.relative(geminiDir, file)} contains Claude tool "${forbidden}" in allowed-tools: "${allowedTools}"`
          );
        }
      }

      // Assert Antigravity agents normalize model to valid Antigravity values (never raw sonnet/opus)
      for (const agentFile of installedAgents) {
        const fmMatch = fs.readFileSync(agentFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch && /^model:/m.test(fmMatch[1])) {
          assert.ok(
            /^model:\s*(?:inherit|flash|pro|flash_lite)\s*$/m.test(fmMatch[1]),
            `Antigravity agent ${path.basename(agentFile)} must normalize model to inherit/flash/pro/flash_lite`
          );
        }
      }

      // Assert hooks.json contains relative script paths
      const hooksJsonContent = JSON.parse(fs.readFileSync(geminiSettings, 'utf8'));
      assert.ok(hooksJsonContent.hooks && hooksJsonContent.hooks.PreToolUse);
      const preToolUseCmd = hooksJsonContent.hooks.PreToolUse[0].hooks[0].command;
      const scriptPath = preToolUseCmd.replace(/^node\s+["']?([^"']+)["']?$/, '$1');
      assert.ok(
        !path.isAbsolute(scriptPath) && scriptPath.includes('hooks/ami-pre-tool-use.js'),
        `Antigravity hook command must use relative script path: ${preToolUseCmd}`
      );

      fs.rmSync(tmpHome, { recursive: true, force: true });
    });
  });

  describe('3. OpenAI Codex E2E Installation', () => {
    it('simulates full Codex installation in path with spaces and dollar signs, asserting zero placeholder leaks and resolvable skill paths', () => {
      const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-e2e-$special user-codex-'));
      const codexDir = path.join(tmpHome, '.codex');
      const codexUserSkillsDir = path.join(tmpHome, '.agents', 'skills');
      const targetAgentsDir = path.join(codexDir, 'agents');

      // 1. Install skills and agents
      copyRecursiveSync(sourceCodexSkillsDir, codexUserSkillsDir, 'codex', { codexUserSkillsDir });
      copyRecursiveSync(sourceCodexAgentsDir, targetAgentsDir, 'codex', { codexUserSkillsDir });

      // 2. Install Codex hooks
      const hooksMerged = installCodexHooks(codexDir);
      assert.strictEqual(hooksMerged, true, 'Codex hooks merge must return true');

      // 3. Install Codex AGENTS.md rules
      const codexRuleContent = `## 🤖 Amiga IA Universal Directives\n- Workflow Orchestration.`;
      const codexAgentsMdPath = path.join(codexDir, 'AGENTS.md');
      const rulesMerged = mergeMarkdownBlock(codexAgentsMdPath, codexRuleContent, 'AMIGA_IA_RULES');
      assert.strictEqual(rulesMerged, true, 'Codex rules merge must return true');

      // Assertions
      const installedSkills = collectFilesRecursively(codexUserSkillsDir);
      const installedAgents = collectFilesRecursively(targetAgentsDir);

      assert.ok(installedSkills.length >= 22, `Expected >= 22 installed skill files, got ${installedSkills.length}`);
      assert.strictEqual(installedAgents.length, 12, `Expected exactly 12 agent TOML files, got ${installedAgents.length}`);

      const allCodexFiles = [...installedSkills, ...installedAgents];
      const skillRefRegex = /(?:[A-Za-z]:[\\/]|(?:\/[^/\s]+)+[\\/])(ami-[a-z0-9-]+)[\\/]SKILL\.md/g;

      for (const file of allCodexFiles) {
        const content = fs.readFileSync(file, 'utf8');

        // ZERO __AMIGA_CODEX_SKILLS_DIR__ occurrences anywhere
        assert.strictEqual(
          content.includes('__AMIGA_CODEX_SKILLS_DIR__'),
          false,
          `Codex installed file ${path.relative(tmpHome, file)} contains unexpanded __AMIGA_CODEX_SKILLS_DIR__ placeholder!`
        );

        // Every referenced skill path must physically resolve to an existing SKILL.md
        let match;
        while ((match = skillRefRegex.exec(content)) !== null) {
          const referencedSkillName = match[1];
          const targetSkillFile = path.join(codexUserSkillsDir, referencedSkillName, 'SKILL.md');
          assert.ok(
            fs.existsSync(targetSkillFile),
            `Referenced skill "${referencedSkillName}" from ${path.relative(tmpHome, file)} does not exist at ${targetSkillFile}`
          );
        }
      }

      // Assert sandbox_mode = "read-only" in the 4 read-only agents
      for (const roAgent of READ_ONLY_CODEX_AGENTS) {
        const agentFile = path.join(targetAgentsDir, roAgent);
        assert.ok(fs.existsSync(agentFile), `Expected ${roAgent} to exist`);
        const content = fs.readFileSync(agentFile, 'utf8');
        assert.match(
          content,
          /sandbox_mode\s*=\s*["']read-only["']/,
          `${roAgent} must declare sandbox_mode = "read-only"`
        );
      }

      // Assert absence of sandbox_mode in write-enabled agents
      for (const weAgent of WRITE_ENABLED_CODEX_AGENTS) {
        const agentFile = path.join(targetAgentsDir, weAgent);
        assert.ok(fs.existsSync(agentFile), `Expected ${weAgent} to exist`);
        const content = fs.readFileSync(agentFile, 'utf8');
        assert.doesNotMatch(
          content,
          /sandbox_mode\s*=\s*["']read-only["']/,
          `${weAgent} must NOT declare sandbox_mode = "read-only"`
        );
      }

      // Assert hooks.json is valid
      const hooksJsonPath = path.join(codexDir, 'hooks.json');
      assert.ok(fs.existsSync(hooksJsonPath), 'Codex hooks.json must exist');
      const hooksJson = JSON.parse(fs.readFileSync(hooksJsonPath, 'utf8'));
      assert.ok(hooksJson.hooks && hooksJson.hooks.PreToolUse && hooksJson.hooks.PostToolUse);

      // Assert AGENTS.md rules block exists
      const codexAgentsMdContent = fs.readFileSync(codexAgentsMdPath, 'utf8');
      assert.ok(codexAgentsMdContent.includes('AMIGA_IA_RULES_START:DO_NOT_EDIT'));
      assert.ok(codexAgentsMdContent.includes('Amiga IA Universal Directives'));

      fs.rmSync(tmpHome, { recursive: true, force: true });
    });
  });
});
