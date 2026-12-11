const { execFileSync } = require('child_process');
const fs = require('fs');

// Platform contract: Claude Code reads stdout JSON (hookSpecificOutput.additionalContext) and ignores
// stderr on exit 0; Antigravity requires a stdout JSON object and reads advisories from stderr.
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

function extractModifiedContent(args) {
  if (!args || typeof args !== 'object') return '';
  // new_source covers Claude Code's NotebookEdit.
  const directFields = [args.Replacement, args.new_str, args.new_string, args.Content, args.content, args.patch, args.new_source];
  for (const field of directFields) {
    if (typeof field === 'string' && field.length > 0) return field;
  }
  if (Array.isArray(args.edits)) {
    // new_string covers Claude Code's MultiEdit.
    return args.edits.map(e => e?.new_text || e?.new_string || e?.replacement || e?.Replacement || '').join('\n');
  }
  return '';
}

const platformFlag = readPlatformFlag(process.argv.slice(2));
const advisories = [];
let claudeMode = platformFlag === 'claude';

function advise(message) {
  if (claudeMode) advisories.push(message);
  else console.error(message);
}

const chunks = [];
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (!platformFlag) claudeMode = isClaudePayload(input);
    const toolArgs = input.toolCall?.args || input.tool_input || input;
    const filePath = toolArgs.file_path || toolArgs.notebook_path || toolArgs.Path || toolArgs.TargetFile || toolArgs.AbsolutePath || toolArgs.target_file || toolArgs.path || '';

    let added = extractModifiedContent(toolArgs);

    if (!added && filePath && fs.existsSync(filePath)) {
      try {
        const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
        // execFileSync passes the path as an argv entry, so a crafted file name cannot reach a shell.
        execFileSync('git', ['ls-files', '--error-unmatch', '--', filePath], { stdio: 'pipe', env: gitEnv });
        const diff = execFileSync('git', ['diff', '-U0', '--', filePath], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: gitEnv });
        // Only added lines count; removed lines and the "+++" header must not trigger the warning.
        added = diff.split(/\r?\n/).filter(line => line.startsWith('+') && !line.startsWith('+++')).join('\n');
      } catch {
        added = fs.readFileSync(filePath, 'utf8');
      }
    }

    if (added && /console\.log|debugger|TODO|FIXME/.test(added)) {
      const targetLabel = filePath ? `in modified lines of ${filePath}` : 'in recent tool modifications';
      advise(`Warning: Detected debug statements or TODOs ${targetLabel}. Review before commit.`);
    }

    if (filePath && fs.existsSync(filePath)) {
      const normalizedPath = filePath.replace(/\\/g, '/');
      if (normalizedPath.endsWith('.json')) {
        try {
          JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^﻿/, ''));
        } catch (err) {
          advise(`PostToolUse Verification Error: Invalid JSON syntax in ${filePath}: ${err.message}`);
        }
      } else if (/(?:^|\/)(?:skills\/[^/]+\/SKILL\.md|agents\/[^/]+\.md)$/.test(normalizedPath)) {
        const mdContent = fs.readFileSync(filePath, 'utf8').replace(/^﻿/, '');
        if (!/^---\r?\n[\s\S]*?\r?\n---/.test(mdContent)) {
          advise(`PostToolUse Verification Error: Missing YAML frontmatter in ${filePath}.`);
        }
        if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(mdContent)) {
          advise(`PostToolUse Verification Warning: Emoji characters detected in ${filePath} (violates no-emoji prompt hygiene).`);
        }
      }
    }
  } catch { /* Don't block on parse errors */ }
  finally {
    if (claudeMode) {
      if (advisories.length > 0) {
        console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: advisories.join('\n') } }));
      }
    } else {
      console.log(JSON.stringify({}));
    }
    process.exit(0);
  }
});
