# Architecture Specification: Multi-Engine Guardrail Hooks

This document details the multi-shell hooks architecture and runtime security guardrails in **Amiga IA**.

---

## 1. Overview & Objectives

Hooks in Amiga IA act as non-blocking guardrails that provide real-time advisory guidance, protect sensitive files, and enforce best practices before and after tool executions (such as running shell commands or modifying code files).

### Core Design Goals
- **Multi-Platform Support:** One Node.js implementation runs on Windows, macOS, and Linux for Claude Code and Antigravity; Codex has its own Node.js scripts.
- **Zero Token Waste:** Lightweight parameter-based dispatch via external runtime scripts instead of embedding large inline shell scripts in settings files (ADR-004).
- **Non-Blocking Safety:** Hooks execute defensively and return `exit 0` on advisory paths so an advisory script failure never halts the user's coding session. Only the explicit secret and path guards exit `2` to block.

---

## 2. Hook Engines

The installer registers Node.js scripts only. Claude Code has no engine choice: the optional `amiga-ia-hooks` plugin ships the hooks, installed by default and declined with `--no-hooks` (see [Plugin Architecture](plugin-architecture.md), [ADR-028](../adr/028-claude-code-native-plugin-distribution.md) and [ADR-029](../adr/029-optional-claude-hooks-plugin.md)).

| Engine | Primary Entrypoint | Registered By | Best Suited For |
|---|---|---|---|
| **Universal Node.js (Claude Code)** | `hooks/scripts/ami-pre-tool-use.js`<br>`hooks/scripts/ami-post-tool-use.js` | The `amiga-ia` plugin's `hooks/hooks.json` (exec form: `node` plus `args`) | Claude Code. |
| **Universal Node.js (Antigravity)** | Same scripts | `~/.gemini/config/hooks.json` (`node ./hooks/<script>`) | Antigravity. |
| **Codex Node.js** | `hooks/scripts/ami-codex-pre-tool-use.js`<br>`hooks/scripts/ami-codex-post-tool-use.js` | `~/.codex/hooks.json` | Codex-native lifecycle schema and `hookSpecificOutput` advisory context. |
| **PowerShell / Bash (not registered)** | `hooks/scripts/ami-hooks.ps1`<br>`hooks/scripts/ami-hooks.sh` | Nothing. Kept as standalone implementations of the same guards, covered by `tests/hooks_platform_output.test.js`. | Manual use outside the installer. |

---

## 3. Event Interceptions & Behaviors

### 3.1 `PreToolUse` (Pre-Execution Interception)
- **Git Commit Formatting:** When a `git commit` command is detected, the hook outputs an advisory to ensure the user uses `ami-ship-change` (commit-only mode` for proper Conventional Commit formatting.
- **Git Push Protection:** When a `git push` command is detected, the hook outputs an advisory to run `ami-ship-change` (with `ami-change-validator`) before pushing code.
- **Pull Request Creation:** When a `gh pr create` command is detected, the hook advises running `ami-ship-change` (`pr` mode) or `ami-detect-pr-conflicts` before publishing the PR.


### 3.2 `PostToolUse` (Post-Execution Validation)
- **Debug Artifact Inspection:** Inspects modified code files for leftover `console.log`, `debugger;`, `print()`, or breakpoint statements.
- **Syntax & Lint Sanity:** Verifies that no syntax errors were introduced during code writes.

---

## 4. Parameter Normalization & Protocol Compliance

### 4.1 Input Payload Normalization
Claude Code and Antigravity pass tool call payloads with different schema conventions:
- **Claude Code:** Nested under `tool_input` (e.g., `tool_input.command`, `tool_input.file_path`).
- **Antigravity:** Protojson camelCase nested under `toolCall.args` (e.g., `toolCall.args.CommandLine`, `toolCall.args.TargetFile`, `toolCall.args.AbsolutePath`).

The universal scripts normalize arguments dynamically:

```javascript
// Universal argument extraction across AI assistants
const toolArgs = input.toolCall?.args || input.tool_input || input;
const command = toolArgs.command || toolArgs.CommandLine || toolArgs.command_line || '';
const filePath = toolArgs.file_path || toolArgs.TargetFile || toolArgs.AbsolutePath || toolArgs.target_file || toolArgs.path || '';
```

### 4.2 Standard Output Protocol (Stdout JSON)
The scripts select an output contract from a platform flag (`--platform claude`, or `-Platform claude` for PowerShell) or by auto-detecting Claude from a payload that has `hook_event_name` and no `toolCall` (ADR-023).

**Claude Code mode:**
1. **Advisories:** emitted on stdout as one JSON object, `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"..."}}`, with exit code `0`. Claude Code never shows the stderr of an exit-0 hook to the model, so stderr is not used for advisories.
2. **Nothing to say:** empty stdout.
3. **No `decision`:** the top-level `decision` field is deprecated for `PreToolUse` (`approve` and `block` map to `allow` and `deny`), so it is never emitted.
4. **Blocking guards:** secret and path guards write to stderr and exit `2`.

**Antigravity and legacy mode (unchanged):**
1. **Advisory Reminders & Warnings:** printed to standard error.
2. **Standard Output:** Antigravity's lifecycle runner parses stdout as structured JSON, so the scripts emit valid JSON (`{"decision":"allow"}` or `{}`) in a `finally` block before exiting with code `0`.

The Codex scripts (`ami-codex-*.js`) keep their own Codex-native schema.

### 4.3 Working Directory (CWD) & Relative Path Standards
- **Antigravity (`~/.gemini/config/hooks.json`):** Antigravity sets the hook execution working directory directly to the folder containing `hooks.json` (`~/.gemini/config/`). Therefore, hooks are configured with clean relative paths (`node ./hooks/ami-pre-tool-use.js`). This avoids Windows drive letter quote escaping bugs and keeps the installation machine-portable.
- **Claude Code (`amiga-ia` plugin, `hooks/hooks.json`):** The plugin declares the hooks in exec form (`command` plus `args`, no `shell` key): `node ${CLAUDE_PLUGIN_ROOT}/hooks/scripts/<script> --platform claude`. `${CLAUDE_PLUGIN_ROOT}` resolves to the plugin's install folder, so no absolute path is written into user configuration. Matchers are `Bash|PowerShell` for command events and `Edit|MultiEdit|Write|NotebookEdit` for edit events. Claude Code attributes a block to the plugin.

### 4.4 Legacy Hook Entries in settings.json
Installs made before [ADR-028](../adr/028-claude-code-native-plugin-distribution.md) merged hook entries into `~/.claude/settings.json`. With the plugin installed, they would run every hook twice, so the installer treats them as legacy:
- **Migration:** The first plugin install copies `settings.json` to `settings.json.amiga-backup` when no backup exists, then removes the Amiga entries.
- **Ownership:** Entries are identified one by one (command plus args) against Amiga script file names and distinctive legacy inline markers, never by stringifying a whole matcher group. User hooks that share a group, or contain words such as `TODO|FIXME`, are preserved. Flat legacy entries (`matcher` and `command` with no `hooks` array) are evaluated as single entries.
- **Writes:** Atomic (temporary file, then rename), resolving symlinks first so a linked `settings.json` stays linked.
- **Uninstall:** Asks about `settings.json` hooks only when legacy Amiga entries remain.
- **`doctor`:** Warns about Amiga hooks left in `settings.json` and recommends `ami install`.
