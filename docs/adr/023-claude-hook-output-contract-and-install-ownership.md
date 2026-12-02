# 23. Claude Code Hook Output Contract, Exec-Form Hook Config, and Name-Based Install Ownership

Date: 2026-12-01

## Status

Accepted

## Context

Four defects in how the installer and the hook scripts integrated with Claude Code shared one root cause: behavior was designed for one platform's contract and reused for another without verification against the official specification (https://code.claude.com/docs/en/hooks).

1. **Hook output was invisible to the model.** The universal hook scripts printed advisories to stderr and `{"decision":"allow"}` to stdout, which matches the Antigravity runner. Claude Code never shows the stderr of a hook that exits 0 to the model, and the top-level `decision` field is deprecated for `PreToolUse` (`approve` and `block` map to `allow` and `deny`). Advisories therefore never reached the model.
2. **Hook configuration was partly invalid.** The pwsh engine wrote `"shell": "pwsh"`, but Claude Code accepts only `bash` or `powershell` for `shell`, and ignores it when `args` is set. Matchers did not cover the `PowerShell` tool, `MultiEdit`, or `NotebookEdit`.
3. **Hook ownership was inferred from stringified matcher groups.** Removing Amiga hooks by searching the serialized group also removed user hooks that shared the group or contained a word such as `TODO|FIXME`.
4. **Cleanup deleted by prefix.** Any `ami-*` entry in the install directory was treated as Amiga-owned, so a user's own `ami-*` skill could be deleted on update or uninstall.

Two smaller gaps compounded these: installed Claude skills kept repo-relative references (`skills/ami-x/SKILL.md`) that do not resolve from a user's project, and non-interactive installs silently skipped rules and hooks.

## Decision

1. **Per-platform hook output contract.** Hook scripts (`ami-pre-tool-use.js`, `ami-post-tool-use.js`, `ami-hooks.ps1`, `ami-hooks.sh`) take a platform flag (`--platform claude`, or `-Platform claude` for PowerShell) and auto-detect Claude when the payload has `hook_event_name` and no `toolCall`.
   - **Claude mode:** an advisory is written to stdout as a single JSON object `{"hookSpecificOutput":{"hookEventName":...,"additionalContext":...}}` with exit 0. When there is nothing to say, stdout is empty. The scripts never emit `decision`. Secret and path guards keep writing to stderr and exit 2, which is the blocking contract.
   - **Antigravity and legacy mode:** unchanged, byte for byte (`{"decision":"allow"}` or `{}` on stdout, advisories on stderr). The Codex scripts are unchanged.
2. **Exec-form Claude hook configuration.** The installer writes Claude hooks as `command` plus `args` with no `shell` key. The Node engine runs `node <abs script> --platform claude`. The pwsh engine runs `pwsh -NoProfile -ExecutionPolicy Bypass -File <abs script> -Event <event> -Platform claude`. The bash engine keeps `shell: bash` with a command string that ends in `--platform claude`. Claude matchers are `Bash|PowerShell` for command events and `Edit|MultiEdit|Write|NotebookEdit` for edit events. The Antigravity configuration keeps relative `node ./hooks/...` commands. The `hooks-pwsh.json` reference file follows the exec form.
3. **Per-entry hook ownership.** An entry is Amiga-owned when its command and args reference an Amiga script file name or a distinctive legacy inline marker. Matcher groups are never stringified as a whole, so user hooks that share a group, or contain generic words, survive. Flat entries written by the earliest installers (`matcher` and `command` side by side, with no `hooks` array) are evaluated as single entries, so they are still removed. `settings.json` is written atomically (temporary file, then rename) after resolving symlinks, so a `settings.json` linked from a dotfiles repository stays linked. Uninstall keeps `settings.json.amiga-backup`.
4. **Name-based install ownership.** Cleanup deletes an `ami-*` skill or agent only when its name is (a) shipped by a pack today, (b) listed in `registry/retired-names.json` (names earlier releases shipped and later renamed or removed), or (c) recorded in the target's receipt `.amiga-version.json` `files`, which is now populated on install, add, and remove. Any other `ami-*` entry is treated as the user's and is never deleted. `tests/retired_names.test.js` fails CI when a name found in the git history of `skills/` or `agents/` is not owned by one of these sources, so removing or renaming a skill or agent requires adding its old name to `registry/retired-names.json`. CI checks out full history (`fetch-depth: 0`) for this reason; the test skips only on local shallow clones.
5. **Absolute skill references in Claude installs.** Repo-relative skill references in installed Claude skills and agents are rewritten to the absolute installed path under `~/.claude/skills/`, mirroring the existing Codex build rewrite. Antigravity files are untouched.

Supporting behavior: non-interactive installs (`-y`) still skip rules and hooks by default, now say so, and accept `--with-rules` and `--with-hooks` (hooks use the Node engine) for all three assistants. Doctor flags outdated Claude hook entries (missing platform flag, or `shell: pwsh`) and hook scripts referenced in `settings.json` that do not exist, including paths that contain spaces. The bash reference config (`hooks.json`, mirrored to `hooks/hooks.json`) keeps its generic, relative form because it is a repository reference, not what the installer writes for Claude. Agents that run approval gates as subagents have a return contract: without a user channel they return the draft and open questions instead of guessing.

## Consequences

- **Positive:**
  - Advisories reach the model on Claude Code, and nothing depends on deprecated `decision` semantics.
  - Windows hook registration uses valid, deduplicable exec-form entries (continuing ADR-004).
  - User hooks, and user-authored `ami-*` skills and agents, survive install, update, and uninstall.
  - Installed Claude skills resolve cross-skill references from any project.
- **Trade-off:**
  - Ownership is by name, not by content. A user skill that reuses a shipped or retired Amiga name is treated as Amiga-owned and can be overwritten or removed. Users who customize a shipped skill should rename it.
  - Maintainers must add a name to `registry/retired-names.json` whenever a skill or agent is removed or renamed; CI enforces this where git history is available.
  - The hook scripts carry two output modes that must stay in sync across the `.js`, `.ps1`, and `.sh` entrypoints; `tests/hooks_platform_output.test.js` covers the contract.
