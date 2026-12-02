const { test, describe } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

describe('Universal Hook Scripts Compatibility Tests', () => {

  const preScript = path.resolve(__dirname, '../hooks/scripts/ami-pre-tool-use.js');
  const postScript = path.resolve(__dirname, '../hooks/scripts/ami-post-tool-use.js');
  const codexPreScript = path.resolve(__dirname, '../hooks/scripts/ami-codex-pre-tool-use.js');
  const codexPostScript = path.resolve(__dirname, '../hooks/scripts/ami-codex-post-tool-use.js');

  test('ami-pre-tool-use.js should trigger reminders when using Antigravity toolCall.args.CommandLine parameter and emit valid stdout JSON', () => {
    const inputPayload = JSON.stringify({
      toolCall: {
        name: 'run_command',
        args: {
          CommandLine: 'git push origin main'
        }
      }
    });

    const result = spawnSync('node', [preScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Reminder: Run ami-ship-change (with ami-change-validator) before pushing code.'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, { decision: 'allow' });
  });

  test('ami-pre-tool-use.js should keep the legacy stderr + allow contract for tool_input payloads without hook_event_name or --platform', () => {
    const inputPayload = JSON.stringify({
      tool_input: {
        command: 'git commit -m "test"'
      }
    });

    const result = spawnSync('node', [preScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Reminder: Use ami-ship-change (commit-only mode) for proper commit formatting.'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, { decision: 'allow' });
  });

  test('ami-pre-tool-use.js should exit 0 and emit valid stdout JSON even on malformed input', () => {
    const result = spawnSync('node', [preScript], {
      input: 'not-valid-json',
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, { decision: 'allow' });
  });

  test('ami-post-tool-use.js should detect debug statements using Antigravity toolCall.args.TargetFile parameter and emit valid stdout JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-post-test-'));
    const tmpFile = path.join(tmpDir, 'test-file.js');
    fs.writeFileSync(tmpFile, 'function test() { console.log("debug"); }');

    const inputPayload = JSON.stringify({
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: tmpFile
        }
      }
    });

    const result = spawnSync('node', [postScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Warning: Detected debug statements or TODOs in modified lines of'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('ami-post-tool-use.js should detect debug statements using Antigravity toolCall.args.AbsolutePath parameter', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amiga-post-test-2-'));
    const tmpFile = path.join(tmpDir, 'test-file-2.js');
    fs.writeFileSync(tmpFile, 'const x = 1; // TODO: implement later');

    const inputPayload = JSON.stringify({
      toolCall: {
        name: 'replace_file_content',
        args: {
          AbsolutePath: tmpFile
        }
      }
    });

    const result = spawnSync('node', [postScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Warning: Detected debug statements or TODOs in modified lines of'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('ami-post-tool-use.js should exit 0 and emit valid stdout JSON even on malformed input', () => {
    const result = spawnSync('node', [postScript], {
      input: 'not-valid-json',
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});
  });

  test('ami-post-tool-use.js should detect debug statements directly in-memory from tool args (zero-spawn fast path)', () => {
    const inputPayload = JSON.stringify({
      toolCall: {
        name: 'replace_file_content',
        args: {
          Replacement: 'function add() { console.log("in-memory fast path"); return a + b; }'
        }
      }
    });

    const result = spawnSync('node', [postScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Warning: Detected debug statements or TODOs'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});
  });

  test('ami-post-tool-use.js should detect Claude Code in-memory new_str edits without filesystem dependency', () => {
    const inputPayload = JSON.stringify({
      tool_input: {
        file_path: 'non_existent_virtual_file.js',
        new_str: '// TODO: fixme later\nconst ready = true;'
      }
    });

    const result = spawnSync('node', [postScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Warning: Detected debug statements or TODOs in modified lines of non_existent_virtual_file.js'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});
  });

  test('ami-post-tool-use.js should detect Antigravity 2.0 edit_file and write_file payloads using Path and Replacement/Content in memory (zero-spawn)', () => {
    const inputPayload = JSON.stringify({
      toolCall: {
        name: 'edit_file',
        args: {
          Path: 'src/virtual_agy2_component.js',
          Target: 'const x = 1;',
          Replacement: 'const x = 1; console.log("agy 2.0 edit_file test");'
        }
      }
    });

    const result = spawnSync('node', [postScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.strictEqual(result.stderr.includes('Warning: Detected debug statements or TODOs in modified lines of src/virtual_agy2_component.js'), true);
    const stdoutJson = JSON.parse(result.stdout.trim());
    assert.deepStrictEqual(stdoutJson, {});
  });

  test('ami-codex-pre-tool-use.js should emit hookSpecificOutput for git and gh commands', () => {
    const inputPayload = JSON.stringify({
      tool_name: 'Bash',
      tool_input: { command: 'git commit -m "feat: new feature"' }
    });

    const result = spawnSync('node', [codexPreScript], {
      input: inputPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    const output = JSON.parse(result.stdout.trim());
    assert.ok(output.hookSpecificOutput);
    assert.strictEqual(output.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.ok(output.hookSpecificOutput.additionalContext.includes('ami-ship-change'));
  });

  test('ami-codex-pre-tool-use.js should handle fallback tool input formats and malformed input gracefully', () => {
    const fallbackPayload = JSON.stringify({
      args: { cmd: 'git push origin main' }
    });

    const result = spawnSync('node', [codexPreScript], {
      input: fallbackPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    const output = JSON.parse(result.stdout.trim());
    assert.ok(output.hookSpecificOutput.additionalContext.includes('push workflow'));

    const malformedResult = spawnSync('node', [codexPreScript], {
      input: '{ invalid json',
      encoding: 'utf8'
    });
    assert.strictEqual(malformedResult.status, 0);
    assert.deepStrictEqual(JSON.parse(malformedResult.stdout.trim()), {});
  });

  test('ami-codex-post-tool-use.js should detect debug statements and emit hookSpecificOutput', () => {
    const debugPayload = JSON.stringify({
      tool_name: 'Edit',
      tool_input: { file_path: 'app.js', content: 'console.log("debug test");' }
    });

    const result = spawnSync('node', [codexPostScript], {
      input: debugPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    const output = JSON.parse(result.stdout.trim());
    assert.ok(output.hookSpecificOutput);
    assert.strictEqual(output.hookSpecificOutput.hookEventName, 'PostToolUse');
    assert.ok(output.hookSpecificOutput.additionalContext.includes('debug statements'));
  });

  test('ami-codex-post-tool-use.js should return empty object for clean patches and malformed inputs', () => {
    const cleanPayload = JSON.stringify({
      tool_name: 'Edit',
      tool_input: { file_path: 'app.js', content: 'const a = 1 + 2;' }
    });

    const result = spawnSync('node', [codexPostScript], {
      input: cleanPayload,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 0);
    assert.deepStrictEqual(JSON.parse(result.stdout.trim()), {});

    const malformedResult = spawnSync('node', [codexPostScript], {
      input: 'not-json',
      encoding: 'utf8'
    });
    assert.strictEqual(malformedResult.status, 0);
    assert.deepStrictEqual(JSON.parse(malformedResult.stdout.trim()), {});
  });

});
