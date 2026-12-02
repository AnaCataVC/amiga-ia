const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PRE_HOOK = path.join(ROOT, 'hooks/scripts/ami-pre-tool-use.js');
const POST_HOOK = path.join(ROOT, 'hooks/scripts/ami-post-tool-use.js');
const PS1_HOOK = path.join(ROOT, 'hooks/scripts/ami-hooks.ps1');
const SH_HOOK = path.join(ROOT, 'hooks/scripts/ami-hooks.sh').replace(/\\/g, '/');

// Claude Code only sees stdout JSON on exit 0, so every advisory must travel in
// hookSpecificOutput.additionalContext and no permission decision may be emitted.
function assertClaudeContext(res, eventName, expectedText) {
  assert.strictEqual(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout.trim());
  assert.deepStrictEqual(Object.keys(parsed), ['hookSpecificOutput']);
  assert.strictEqual(parsed.hookSpecificOutput.hookEventName, eventName);
  assert.ok(parsed.hookSpecificOutput.additionalContext.includes(expectedText), parsed.hookSpecificOutput.additionalContext);
  assert.ok(!/"(?:decision|permissionDecision)"/.test(res.stdout));
  assert.ok(!res.stderr.includes(expectedText), 'advisory must not be routed to stderr in Claude mode');
  return parsed.hookSpecificOutput.additionalContext;
}

function assertSilent(res) {
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stdout.trim(), '');
}

function makeSecretRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-platform-sec-'));
  spawnSync('git', ['init'], { cwd: repo });
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'secret.js'), `const k = "${'AKIA' + '1234567890ABCDEF'}";\n`);
  spawnSync('git', ['add', 'secret.js'], { cwd: repo });
  return repo;
}

const claudePre = command => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
const claudePost = (toolName, toolInput) => ({ hook_event_name: 'PostToolUse', tool_name: toolName, tool_input: toolInput });
const MULTI_EDIT = { file_path: 'virtual_multi.js', edits: [{ old_string: 'a', new_string: 'const a = 1;' }, { old_string: 'b', new_string: 'console.log(a);' }] };
const NOTEBOOK_EDIT = { notebook_path: 'virtual.ipynb', cell_id: 'c1', new_source: '# TODO: tidy up\nx = 1' };

let workDir;
before(() => { workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-platform-cwd-')); });
after(() => { fs.rmSync(workDir, { recursive: true, force: true }); });

describe('Node hooks: Claude Code output contract', () => {
  function runNode(script, payload, args = [], cwd = workDir) {
    return spawnSync(process.execPath, [script, ...args], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      cwd,
      encoding: 'utf8'
    });
  }

  it('pre: --platform claude puts the reminder in additionalContext with no decision', () => {
    const res = runNode(PRE_HOOK, { tool_input: { command: 'git commit -m "x"' } }, ['--platform', 'claude']);
    assertClaudeContext(res, 'PreToolUse', 'Reminder: Use ami-ship-change (commit-only mode)');
  });

  it('pre: joins several advisories with newlines', () => {
    const res = runNode(PRE_HOOK, claudePre('gh run watch 1 && gh pr create'), ['--platform=claude']);
    const context = assertClaudeContext(res, 'PreToolUse', 'Notice: Blocking command detected');
    assert.ok(context.includes('\nReminder: Run ami-ship-change (pr mode)'));
  });

  it('pre: --platform=claude prints nothing and exits 0 when nothing matches', () => {
    assertSilent(runNode(PRE_HOOK, claudePre('npm test'), ['--platform=claude']));
  });

  it('pre: --platform claude prints nothing on malformed input', () => {
    assertSilent(runNode(PRE_HOOK, 'not-valid-json', ['--platform', 'claude']));
  });

  it('pre: auto-detects Claude Code from a string hook_event_name without toolCall', () => {
    const res = runNode(PRE_HOOK, claudePre('gh pr create --fill'));
    assertClaudeContext(res, 'PreToolUse', 'ami-detect-pr-conflicts');
  });

  it('pre: a toolCall payload stays legacy even with hook_event_name', () => {
    const res = runNode(PRE_HOOK, { hook_event_name: 'PreToolUse', toolCall: { args: { CommandLine: 'git push' } } });
    assert.strictEqual(res.status, 0);
    assert.deepStrictEqual(JSON.parse(res.stdout.trim()), { decision: 'allow' });
    assert.ok(res.stderr.includes('Reminder: Run ami-ship-change (with ami-change-validator)'));
  });

  it('pre: --platform antigravity overrides auto-detection and keeps the legacy contract', () => {
    const res = runNode(PRE_HOOK, claudePre('git push'), ['--platform', 'antigravity']);
    assert.strictEqual(res.status, 0);
    assert.deepStrictEqual(JSON.parse(res.stdout.trim()), { decision: 'allow' });
    assert.ok(res.stderr.includes('Reminder: Run ami-ship-change (with ami-change-validator)'));
  });

  it('pre: secret guard still blocks with exit 2 and stderr in Claude mode, without stdout decision', () => {
    const repo = makeSecretRepo();
    try {
      const res = runNode(PRE_HOOK, claudePre('git commit -m "x"'), ['--platform', 'claude'], repo);
      assert.strictEqual(res.status, 2);
      assert.ok(res.stderr.includes('SECURITY BLOCK'));
      assert.strictEqual(res.stdout.trim(), '');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('post: MultiEdit edits[].new_string reaches additionalContext', () => {
    const res = runNode(POST_HOOK, claudePost('MultiEdit', MULTI_EDIT));
    assertClaudeContext(res, 'PostToolUse', 'Warning: Detected debug statements or TODOs in modified lines of virtual_multi.js');
  });

  it('post: NotebookEdit new_source reaches additionalContext', () => {
    const res = runNode(POST_HOOK, claudePost('NotebookEdit', NOTEBOOK_EDIT), ['--platform', 'claude']);
    assertClaudeContext(res, 'PostToolUse', 'Warning: Detected debug statements or TODOs');
  });

  it('post: JSON verification errors reach additionalContext', () => {
    const badJson = path.join(workDir, 'broken.json');
    fs.writeFileSync(badJson, '{ "broken": ');
    const res = runNode(POST_HOOK, claudePost('Write', { file_path: badJson, content: '{ "broken": ' }));
    assertClaudeContext(res, 'PostToolUse', 'PostToolUse Verification Error: Invalid JSON syntax');
  });

  it('post: prints nothing and exits 0 for clean Claude edits and malformed input', () => {
    assertSilent(runNode(POST_HOOK, claudePost('Edit', { file_path: 'clean.js', new_string: 'const ok = true;' })));
    assertSilent(runNode(POST_HOOK, 'not-valid-json', ['--platform', 'claude']));
  });

  it('post: legacy Antigravity payload keeps {} on stdout and the warning on stderr', () => {
    const res = runNode(POST_HOOK, { toolCall: { args: { Path: 'x.js', Replacement: 'debugger;' } } });
    assert.strictEqual(res.status, 0);
    assert.deepStrictEqual(JSON.parse(res.stdout.trim()), {});
    assert.ok(res.stderr.includes('Warning: Detected debug statements or TODOs in modified lines of x.js'));
  });
});

const pwshAvailable = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { encoding: 'utf8' }).status === 0;

describe('PowerShell engine: Claude Code output contract', { skip: pwshAvailable ? false : 'pwsh is not installed' }, () => {
  function runPs1(event, payload, extra = [], cwd = workDir) {
    return spawnSync('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1_HOOK, '-Event', event, ...extra], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      cwd,
      encoding: 'utf8'
    });
  }

  it('pre: -Platform claude puts the reminder in additionalContext', () => {
    const res = runPs1('PreToolUse', { tool_input: { command: 'git commit -m "x"' } }, ['-Platform', 'claude']);
    assertClaudeContext(res, 'PreToolUse', 'Reminder: Use ami-ship-change (commit-only mode)');
  });

  it('pre: auto-detects Claude Code from hook_event_name', () => {
    assertClaudeContext(runPs1('PreToolUse', claudePre('gh pr create')), 'PreToolUse', 'ami-detect-pr-conflicts');
  });

  it('pre: prints nothing when nothing matches', () => {
    assertSilent(runPs1('PreToolUse', claudePre('npm test'), ['-Platform', 'claude']));
  });

  it('pre: legacy payload without flag keeps stderr reminders and empty stdout', () => {
    const res = runPs1('PreToolUse', { tool_input: { command: 'git push' } });
    assertSilent(res);
    assert.ok(res.stderr.includes('Reminder: Run ami-ship-change (with ami-change-validator)'));
  });

  it('pre: secret guard still blocks with exit 2 and stderr in Claude mode', () => {
    const repo = makeSecretRepo();
    try {
      const res = runPs1('PreToolUse', claudePre('git commit -m "x"'), ['-Platform', 'claude'], repo);
      assert.strictEqual(res.status, 2);
      assert.ok(res.stderr.includes('SECURITY BLOCK'));
      assert.strictEqual(res.stdout.trim(), '');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('post: MultiEdit and NotebookEdit content reach additionalContext', () => {
    assertClaudeContext(runPs1('PostToolUse', claudePost('MultiEdit', MULTI_EDIT)), 'PostToolUse', 'Warning: Detected debug statements or TODOs in modified lines of virtual_multi.js');
    assertClaudeContext(runPs1('PostToolUse', claudePost('NotebookEdit', NOTEBOOK_EDIT)), 'PostToolUse', 'Warning: Detected debug statements or TODOs');
  });
});

function findBash() {
  if (process.platform !== 'win32') {
    return spawnSync('bash', ['-c', 'exit 0']).status === 0 ? 'bash' : null;
  }
  // On Windows, a bare "bash" may resolve to WSL, which cannot read Windows paths; use Git Bash.
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout;
  if (!execPath) return null;
  const gitRoot = path.resolve(execPath.trim(), '..', '..', '..');
  return [path.join(gitRoot, 'bin', 'bash.exe'), path.join(gitRoot, 'usr', 'bin', 'bash.exe')].find(p => fs.existsSync(p)) || null;
}

const bashPath = findBash();

describe('POSIX engine: Claude Code output contract', { skip: bashPath ? false : 'no usable bash (Git Bash on Windows)' }, () => {
  function runSh(event, payload, extra = [], cwd = workDir) {
    return spawnSync(bashPath, [SH_HOOK, '-e', event, ...extra], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      cwd,
      encoding: 'utf8'
    });
  }

  it('pre: --platform claude puts escaped reminders in valid additionalContext JSON', () => {
    const res = runSh('PreToolUse', { tool_input: { command: 'gh run watch 1 && git commit -m "x"' } }, ['--platform', 'claude']);
    const context = assertClaudeContext(res, 'PreToolUse', 'Reminder: Use ami-ship-change (commit-only mode)');
    assert.ok(context.includes('subagent orchestration.\nReminder:'), context);
  });

  it('pre: auto-detects Claude Code from hook_event_name', () => {
    assertClaudeContext(runSh('PreToolUse', claudePre('gh pr create')), 'PreToolUse', 'ami-detect-pr-conflicts');
  });

  it('pre: prints nothing when nothing matches', () => {
    assertSilent(runSh('PreToolUse', claudePre('npm test'), ['--platform=claude']));
  });

  it('pre: legacy payload without flag keeps stderr reminders and empty stdout', () => {
    const res = runSh('PreToolUse', { toolCall: { args: { CommandLine: 'git push' } } });
    assertSilent(res);
    assert.ok(res.stderr.includes('Reminder: Run ami-ship-change (with ami-change-validator)'));
  });

  it('pre: secret guard still blocks with exit 2 and stderr in Claude mode', () => {
    const repo = makeSecretRepo();
    try {
      const res = runSh('PreToolUse', claudePre('git commit -m "x"'), ['--platform', 'claude'], repo);
      assert.strictEqual(res.status, 2);
      assert.ok(res.stderr.includes('SECURITY BLOCK'));
      assert.strictEqual(res.stdout.trim(), '');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('post: MultiEdit and NotebookEdit content reach additionalContext', () => {
    assertClaudeContext(runSh('PostToolUse', claudePost('MultiEdit', MULTI_EDIT)), 'PostToolUse', 'Warning: Detected debug statements or TODOs in modified lines of virtual_multi.js');
    assertClaudeContext(runSh('PostToolUse', claudePost('NotebookEdit', NOTEBOOK_EDIT)), 'PostToolUse', 'Warning: Detected debug statements or TODOs');
  });
});
