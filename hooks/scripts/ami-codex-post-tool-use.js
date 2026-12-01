const fs = require('fs');

const chunks = [];
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  let output = {};
  const notes = [];
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString());
    const toolInput = input.tool_input || input.toolCall?.args || input.args || {};
    const changedContent = JSON.stringify(toolInput);
    if (/console\.log|debugger|TODO|FIXME/.test(changedContent)) {
      notes.push('Review the recent patch for debug statements or unresolved TODO/FIXME markers.');
    }

    const filePath = toolInput.file_path || toolInput.Path || toolInput.TargetFile || toolInput.AbsolutePath || toolInput.target_file || toolInput.path || '';
    if (filePath && fs.existsSync(filePath)) {
      const normalizedPath = filePath.replace(/\\/g, '/');
      if (normalizedPath.endsWith('.json')) {
        try {
          JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
        } catch (err) {
          notes.push(`Invalid JSON syntax in ${filePath}: ${err.message}`);
        }
      } else if (/(?:^|\/)(?:skills\/[^/]+\/SKILL\.md|agents\/[^/]+\.md)$/.test(normalizedPath)) {
        const mdContent = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
        if (!/^---\r?\n[\s\S]*?\r?\n---/.test(mdContent)) {
          notes.push(`Missing YAML frontmatter in ${filePath}.`);
        }
        if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(mdContent)) {
          notes.push(`Emoji characters detected in ${filePath} (violates no-emoji prompt hygiene).`);
        }
      }
    }

    if (notes.length > 0) {
      output = {
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: notes.join(' ')
        }
      };
    }
  } catch { /* Keep hook failures non-blocking. */ }
  process.stdout.write(JSON.stringify(output));
});
