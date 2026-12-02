# Architecture Specification: Multi-Engine Guardrail Hooks

This document details the multi-shell hooks architecture and runtime security guardrails in **Amiga IA**.

---

## 1. Overview & Objectives

Hooks in Amiga IA act as non-blocking guardrails that provide real-time advisory guidance, protect sensitive files, and enforce best practices before and after tool executions (such as running shell commands or modifying code files).

### Core Design Goals
- **Multi-Platform Support:** Native execution across Windows (PowerShell), macOS/Linux (POSIX Bash), and Universal Node.js environments.
- **Zero Token Waste:** Lightweight parameter-based dispatch via external runtime scripts instead of embedding large inline shell scripts in settings files (ADR-004).
- **Non-Blocking Safety:** Hooks execute defensively and return `exit 0` on advisory paths so an advisory script failure never halts the user's coding session. Only the explicit secret and path guards exit `2` to block.

---

## 2. Supported Hook Engines

| Engine | Primary Entrypoint | Invocation Pattern | Best Suited For |
|---|---|---|---|
| **Codex Node.js** | `hooks/scripts/ami-codex-pre-tool-use.js`<br>`hooks/scripts/ami-codex-post-tool-use.js` | Registered in `~/.codex/hooks.json` | Codex-native lifecycle schema and `hookSpecificOutput` advisory context. |
| **Universal Node.js** | `hooks/scripts/ami-pre-tool-use.js`<br>`hooks/scripts/ami-post-tool-use.js` | `node /path/to/ami-pre-tool-use.js` | Cross-platform setups, default for modern environments. Supports Antigravity and Claude Code. |
| **PowerShell (Windows)** | `hooks/scripts/ami-hooks.ps1` | `pwsh -File /path/to/ami-hooks.ps1 -Event PreToolUse` | Windows environments without Node.js global binaries in path. |
| **Bash (POSIX)** | `hooks/scripts/ami-hooks.sh` | `bash /path/to/ami-hooks.sh -e PreToolUse` | Linux/macOS environments using native POSIX shell. |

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
- **Claude Code (`~/.claude/settings.json`):** Claude Code executes hooks from the user's active project workspace directory, requiring resolved absolute paths. The installer writes exec form (`command` plus `args`, no `shell` key): `node <abs script> --platform claude` for the Node engine, and `pwsh -NoProfile -ExecutionPolicy Bypass -File <abs script> -Event <event> -Platform claude` for the PowerShell engine. The bash engine keeps `shell: bash` with a command string ending in `--platform claude`. Claude accepts only `bash` or `powershell` as `shell` values and ignores `shell` when `args` is set. Matchers are `Bash|PowerShell` for command events and `Edit|MultiEdit|Write|NotebookEdit` for edit events.

### 4.4 Hook Ownership in settings.json
Amiga hook entries are identified one by one (command plus args) against Amiga script file names and distinctive legacy inline markers, never by stringifying a whole matcher group. User hooks that share a group, or contain words such as `TODO|FIXME`, are preserved. Flat legacy entries (`matcher` and `command` with no `hooks` array) are evaluated as single entries. Writes to `settings.json` are atomic (temporary file, then rename) and resolve symlinks first, so a linked `settings.json` stays linked. Uninstall keeps `settings.json.amiga-backup`. `doctor` flags outdated Claude entries (missing platform flag, or `shell: pwsh`) and referenced hook scripts that do not exist.
