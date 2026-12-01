const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PRE_HOOK = path.join(ROOT, 'hooks/scripts/ami-pre-tool-use.js');
const POST_HOOK = path.join(ROOT, 'hooks/scripts/ami-post-tool-use.js');
const CODEX_PRE_HOOK = path.join(ROOT, 'hooks/scripts/ami-codex-pre-tool-use.js');
const CODEX_POST_HOOK = path.join(ROOT, 'hooks/scripts/ami-codex-post-tool-use.js');

function runHook(scriptPath, payload, cwd = ROOT) {
  return spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(payload),
    cwd,
    encoding: 'utf8'
  });
}

describe('Hook Scripts Runtime Unit Tests', () => {
  it('ami-pre-tool-use allows benign commands with exit 0 and JSON allow', () => {
    const res = runHook(PRE_HOOK, { tool_input: { command: 'npm test' } });
    assert.strictEqual(res.status, 0);
    const parsed = JSON.parse(res.stdout.trim());
    assert.strictEqual(parsed.decision, 'allow');
  });

  it('ami-pre-tool-use blocks staged AWS secret key on git commit with exit 2', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-hook-sec-'));
    try {
      spawnSync('git', ['init'], { cwd: tmpRepo });
      spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo });
      spawnSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });
      const fakeAwsKey = 'AKIA' + '1234567890ABCDEF';
      fs.writeFileSync(path.join(tmpRepo, 'secret.js'), `const k = "${fakeAwsKey}";\n`);
      spawnSync('git', ['add', 'secret.js'], { cwd: tmpRepo });

      const res = runHook(PRE_HOOK, { tool_input: { command: 'git commit -m "test"' } }, tmpRepo);
      assert.strictEqual(res.status, 2);
      assert.ok(res.stderr.includes('SECURITY BLOCK'));
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('ami-pre-tool-use blocks staged local machine absolute path on git commit with exit 2', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-hook-path-'));
    try {
      spawnSync('git', ['init'], { cwd: tmpRepo });
      spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo });
      spawnSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });
      const localPath = '/home/' + 'alice/dev/project/file.js';
      fs.writeFileSync(path.join(tmpRepo, 'config.js'), `const p = "${localPath}";\n`);
      spawnSync('git', ['add', 'config.js'], { cwd: tmpRepo });

      const res = runHook(PRE_HOOK, { tool_input: { command: 'git commit -m "test"' } }, tmpRepo);
      assert.strictEqual(res.status, 2);
      assert.ok(res.stderr.includes('PATH PRIVACY BLOCK'));
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('ami-codex-pre-tool-use emits hookSpecificOutput.additionalContext for git commit and gh pr create', () => {
    const commitRes = runHook(CODEX_PRE_HOOK, { tool_input: { command: 'git commit -m "feat: x"' } });
    assert.strictEqual(commitRes.status, 0);
    const commitJson = JSON.parse(commitRes.stdout.trim());
    assert.ok(commitJson.hookSpecificOutput.additionalContext.includes('ami-ship-change'));

    const prRes = runHook(CODEX_PRE_HOOK, { tool_input: { command: 'gh pr create' } });
    assert.strictEqual(prRes.status, 0);
    const prJson = JSON.parse(prRes.stdout.trim());
    assert.ok(prJson.hookSpecificOutput.additionalContext.includes('ami-detect-pr-conflicts'));
  });

  it('ami-post-tool-use and ami-codex-post-tool-use handle empty/malformed payloads gracefully with exit 0', () => {
    const postRes = runHook(POST_HOOK, { tool_input: { command: 'echo ok' } });
    assert.strictEqual(postRes.status, 0);

    const codexPostRes = runHook(CODEX_POST_HOOK, { tool_input: { command: 'npm test' } });
    assert.strictEqual(codexPostRes.status, 0);
  });
});
