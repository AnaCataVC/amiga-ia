# 28. Distribute Amiga IA to Claude Code as Native Plugins

Date: 2026-12-09

## Status

Accepted. Supersedes [ADR-001](001-unified-npm-distribution.md) for Claude Code and records that Antigravity already installs as a native plugin. Codex is unchanged. Builds on [ADR-023](023-claude-hook-output-contract-and-install-ownership.md), [ADR-024](024-per-assistant-pack-selection-and-pack-uses.md) and [ADR-027](027-split-cleanroom-and-discovery-out-of-essential.md).

## Context

ADR-001 removed the native plugin manifests and made the npm CLI the only distribution channel. It gave three reasons: manifests drifted from `package.json`, installing through both channels registered duplicate `ami-*` skills, and plugin hooks were more restricted than hooks merged into the user's settings.

All three assistants now have plugin systems with marketplaces. Each reason holds differently per assistant:

- **Claude Code.** A plugin's `hooks/hooks.json` loads with the plugin, runs outside the sandbox, and accepts the exec form with `${CLAUDE_PLUGIN_ROOT}`. The installer would no longer merge hooks into `~/.claude/settings.json`, and that merge is where the ownership defects of ADR-023 came from. Plugin skills and agents are namespaced as `<plugin>:<name>`, so they never collide with a loose `ami-*` copy by name, but both show up in the index while the loose copy exists. Drift goes away if the build generates the manifests from `package.json`.
- **Antigravity.** The installer already writes a native plugin. `bin/setup.js` generates `plugin.json` and `README.md` under `~/.gemini/config/plugins/amiga-ia` and copies the skills and agents into it. ADR-001 no longer describes this assistant.
- **Codex.** Plugins now bundle skills, hooks and MCP servers. The documentation does not say they can carry agent profiles (`.toml`) or AGENTS.md instructions. Its statements on plugin hooks contradict each other, and the Codex changelog lists plugin hook support in CLI 0.175.0, released 2026-12-09. That is not enough to base a decision on.

A spike loaded a plugin built from the source skills, agents and hooks into Claude Code 2.1.337 with `--plugin-dir`:

| Check | Result |
| :--- | :--- |
| `${CLAUDE_PLUGIN_ROOT}` in a `SKILL.md` body | Replaced with the plugin path, with forward slashes. Reading another skill's `SKILL.md` through it worked. |
| `${CLAUDE_PLUGIN_ROOT}` in an agent body | Replaced the same way. |
| Dispatching an agent by its namespaced name | Works. |
| Dispatching an agent by its bare `ami-*` name | Fails with "Agent type not found". |
| Node hook in exec form | Ran, and blocked a staged secret on `git commit` with exit 2. Claude Code attributed the block to the plugin. |
| pwsh hook in exec form | Ran. `${CLAUDE_PLUGIN_ROOT}` arrived in both the arguments and the environment. |
| Plugin installed next to the loose copies | No name collision, but every skill and agent is listed twice. |

Two platform limits shape the decision:

- A plugin cannot load CLAUDE.md content, so the rules block still needs the installer.
- `${CLAUDE_PLUGIN_ROOT}` points only at the plugin that contains the file. One plugin cannot read files from another by path.

The spike also showed a dependency outside this repository. `cleanroom-guard` in [`ami-claude-mods`](https://github.com/AnaCataVC/ami-claude-mods) recognizes the builder and tester by bare name, and removes only a `/` prefix. For `amiga-ia:ami-cleanroom-builder` it recognizes no role, so the guard stops blocking without any error.

## Decision

1. **One Claude Code plugin per pack.** `essential`, `cleanroom`, `discovery`, `data` and `ui` each become a plugin, listed in a marketplace at `.claude-plugin/marketplace.json` in this repository. The `essential` plugin is named `amiga-ia`, and each optional pack is named `amiga-ia-<pack>`. The optional plugins declare `essential` in `dependencies`. This keeps the per-assistant pack selection of ADR-024 and the index savings of ADR-027.
2. **The build generates the plugins.** `npm run build` writes each pack's plugin from `skills/`, `agents/`, `hooks/` and `registry/packs.json`, with the version taken from `package.json`. While generating, it:
   - rewrites references to a skill in the same pack (`skills/ami-x/SKILL.md`) to `${CLAUDE_PLUGIN_ROOT}/skills/ami-x/SKILL.md`, replacing the absolute paths the v6.4.3 installer writes;
   - rewrites references that cross into another pack into invocations by namespaced name, keeping the inline fallbacks required by ADR-027;
   - rewrites every agent dispatch to the namespaced agent name;
   - translates `allowed-tools:` to `tools:` for agents, as the v6.4.3 installer does.
3. **Hooks ship in `essential`.** The existing scripts move into `hooks/hooks.json` in exec form with `${CLAUDE_PLUGIN_ROOT}` and `--platform claude`. The output contract of ADR-023 is unchanged.
4. **`ami` gets smaller for Claude Code.** It still writes the rules block into CLAUDE.md. It registers the marketplace and installs the selected pack plugins through the `claude plugin` CLI. On migration, it removes the loose files recorded in the install receipt, using the name-based ownership of ADR-023, and removes the hook entries it had merged into `settings.json`. It no longer copies skills or agents, and no longer merges hooks.
5. **Antigravity keeps its native plugin.** This ADR records that as the current distribution. The generated `plugin.json` must list exactly the skills installed in the plugin directory.
6. **Codex is unchanged.** Skills stay in `~/.agents/skills/` and agent profiles in `~/.codex/agents/`. This is revisited once Codex plugins can carry agent profiles and its plugin hook documentation is consistent.
7. **Release gate.** The Claude Code plugins ship only after `cleanroom-guard` recognizes the `:` namespace.

## Verification Before Implementation

The spike did not cover these points. Each must be checked on a real install before the release:

- A skill in one plugin invokes a skill or agent of another plugin by namespaced name.
- `claude plugin install` resolves `dependencies` from the same marketplace.
- Each plugin skill's description appears in the capability index.
- The marketplace installs and updates from the GitHub repository, not only from a local path.

## Consequences

- Hooks stop depending on the merge into the user's `settings.json`.
- Users invoke skills as `/amiga-ia:ami-plan-feature`, or `/amiga-ia-<pack>:<name>` for the optional packs. Any user configuration that names `ami-*` skills or agents bare must be updated, and the release notes must say so.
- Until the migration removes the loose copies, every capability is listed twice.
- `bin/setup.js` loses the copy and merge code for Claude Code but keeps the rules block, the plugin CLI calls, the migration and `doctor`.
- The Claude Code, Antigravity and Codex outputs keep coming from a single source tree, which preserves the single-pass CI of ADR-022.

## Alternatives Considered

- **A single plugin with every pack.** Simpler, because every reference stays a path under `${CLAUDE_PLUGIN_ROOT}`. Rejected because it removes the pack deselection of ADR-024 and ADR-027 for Claude Code.
- **Keep the loose install.** Keeps the merge into `settings.json`, which caused the defects of ADR-023.
- **Ship the plugin alongside the loose install, without migrating.** Lists every capability twice and reproduces the collision risk ADR-001 described.
