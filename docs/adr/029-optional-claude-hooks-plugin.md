# 29. Ship the Claude Code Hooks as an Optional Plugin

Date: 2026-12-11

## Status

Accepted. Amends decision 3 of [ADR-028](028-claude-code-native-plugin-distribution.md) ("Hooks ship in `essential`"). The hook scripts and their output contract ([ADR-023](023-claude-hook-output-contract-and-install-ownership.md)) are unchanged.

## Context

ADR-028 placed the Claude Code hooks inside the core `amiga-ia` plugin. Users who already run their own commit guards then receive every Amiga IA check twice: the secret and local-path scan, the blocking-command notice, and the `ami-ship-change` reminders.

Claude Code has no setting that disables the hooks of one plugin while keeping its skills and agents. The only switches are `disableAllHooks`, which also disables the user's own hooks, and disabling the whole plugin. The Claude Code plugin reference allows a plugin made only of `hooks/hooks.json` and lets a plugin depend on another plugin of the same marketplace.

Antigravity and Codex already treat hooks as a separate choice: the setup wizard asks for them, and `--with-hooks` installs them non-interactively.

## Decision

1. **The hooks move to their own plugin, `amiga-ia-hooks`.** The build writes it next to the pack plugins, with the hook scripts and `hooks/hooks.json` only, and a dependency on `amiga-ia`. No pack plugin ships hooks.
2. **The hooks plugin is installed by default.** Every Claude Code install before this change had the commit guards, so an update must not drop them silently. The wizard asks whether to install the hooks plugin, defaulting to the previous choice, and to yes on a first install. `--no-hooks` declines it non-interactively and `--with-hooks` installs it.
3. **The choice is persisted.** The Claude Code receipt records `hooks: true|false`, so a later install, pack addition or pack removal keeps it. Declining uninstalls a hooks plugin already present.
4. **Removal includes the hooks plugin.** It is uninstalled before the pack plugins, since it depends on the core plugin.

## Consequences

- Users with their own guards can keep the Amiga IA skills and agents without duplicate hooks.
- An existing install keeps its hooks on update: the receipt has no `hooks` field, which reads as installed.
- Claude Code differs from Antigravity and Codex in its default (installed unless declined, versus not installed unless requested), because only Claude Code installs had hooks unconditionally before.
- The marketplace lists one plugin per pack plus `amiga-ia-hooks`.
