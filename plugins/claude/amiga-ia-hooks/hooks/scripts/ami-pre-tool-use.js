const { execSync } = require('child_process');

// Platform contract: Claude Code reads stdout JSON (hookSpecificOutput.additionalContext) and ignores
// stderr on exit 0; Antigravity requires a stdout decision object and reads advisories from stderr.
// The installer passes --platform explicitly; without it, a payload carrying a string hook_event_name
// and no toolCall is treated as Claude Code.
function readPlatformFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--platform') return argv[i + 1] || '';
    if (argv[i].startsWith('--platform=')) return argv[i].slice('--platform='.length);
  }
  return '';
}

function isClaudePayload(input) {
  return Boolean(input) && typeof input.hook_event_name === 'string' && !input.toolCall;
}

const platformFlag = readPlatformFlag(process.argv.slice(2));
const advisories = [];
let claudeMode = platformFlag === 'claude';

function advise(message) {
  if (claudeMode) advisories.push(message);
  else console.error(message);
}

function block(stderrMessage, reason) {
  console.error(stderrMessage);
  // Claude Code takes the denial reason from stderr on exit 2; a stdout decision is only for Antigravity.
  if (!claudeMode) console.log(JSON.stringify({ decision: 'block', reason }));
  process.exit(2);
}

const chunks = [];
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (!platformFlag) claudeMode = isClaudePayload(input);
    const toolArgs = input.toolCall?.args || input.tool_input || input;
    const command = toolArgs.command || toolArgs.CommandLine || toolArgs.command_line || '';

    if (command) {
      // 1. Blocking-wait notice
      if (/^\s*sleep\s+\d+|\bgh\s+run\s+watch\b|\bdocker\s+compose\s+up\b(?!\s.*-d\b)/.test(command)) {
        advise('Notice: Blocking command detected. Consider running in background or using subagent orchestration.');
      }

      // 2. Secret and path check on commit/push
      if (/\bgit\s+(commit|push)\b/.test(command)) {
        try {
          let diffOutput = '';
          const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
          try {
            diffOutput = execSync('git diff --cached -U0', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], env: gitEnv });
            if (!diffOutput.trim()) {
              diffOutput = execSync('git diff HEAD~1..HEAD -U0', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], env: gitEnv });
            }
          } catch {
            diffOutput = '';
          }

          if (diffOutput) {
            const addedLines = diffOutput
              .split(/\r?\n/)
              .filter(l => l.startsWith('+') && !l.startsWith('+++'));

            const secretPatterns = [
              /AKIA[0-9A-Z]{16}/,
              /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
              /xox[baprs]-[0-9A-Za-z-]{10,}/,
              /gh[pousr]_[A-Za-z0-9]{36,}/,
              /AIza[0-9A-Za-z_\-]{35}/,
              /(?:api[_-]?key|secret|access[_-]?token|auth[_-]?token|password|passwd)\s*[:=]\s*["'][A-Za-z0-9/+_\-]{16,}["']/i
            ];
            const secretAllowlist = /(?:getenv|environ|process\.env|config\[|settings\.|<[^>]+>|\$\{|example|placeholder|changeme|your[_-]|xxxx|\*\*\*|pragma:\s*allowlist\s*secret)/i;

            for (const line of addedLines) {
              if (secretAllowlist.test(line)) continue;
              for (const pat of secretPatterns) {
                if (pat.test(line)) {
                  block(
                    `SECURITY BLOCK: Potential secret detected in git diff: ${pat}. Bypass with 'pragma: allowlist secret' if intentional.`,
                    'Security policy violation: detected credential in diff.'
                  );
                }
              }
            }

            const pathPattern = /(?:C:\\Users\\[a-zA-Z0-9_.-]+|\/(?:home|Users)\/[a-zA-Z0-9_.-]+)/i;
            const pathAllowlist = /(?:<[^>]+>|\.\.\.|example|placeholder|pragma:\s*allowlist\s*path)/i;
            for (const line of addedLines) {
              if (pathAllowlist.test(line)) continue;
              if (pathPattern.test(line)) {
                block(
                  "PATH PRIVACY BLOCK: Absolute local machine path detected in git diff. Use relative paths or bypass with 'pragma: allowlist path'.",
                  'Privacy policy violation: detected local absolute path in diff.'
                );
              }
            }
          }
        } catch { /* Ignore git execution issues */ }
      }

      if (command.includes('git commit')) {
        advise('Reminder: Use amiga-ia:ami-ship-change (commit-only mode) for proper commit formatting.');
      }
      if (command.includes('git push')) {
        advise('Reminder: Run amiga-ia:ami-ship-change (with amiga-ia:ami-change-validator) before pushing code.');
      }
      if (command.includes('gh pr create')) {
        advise('Reminder: Run amiga-ia:ami-ship-change (pr mode) or amiga-ia:ami-detect-pr-conflicts before creating a PR.');
      }
    }
  } catch { /* Don't block on parse errors */ }
  finally {
    if (claudeMode) {
      // No decision field: a PreToolUse decision would override Claude Code's own permission prompt.
      if (advisories.length > 0) {
        console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: advisories.join('\n') } }));
      }
    } else {
      console.log(JSON.stringify({ decision: 'allow' }));
    }
    process.exit(0);
  }
});
