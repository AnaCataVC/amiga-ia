# Amiga IA CLI (`ami`) — User & Installation Guide

[English](cli-installation-guide.md) | [Español](cli-installation-guide.es.md)

`ami` (also available via `amiga-ia-setup`) is the official command-line interface for **Amiga IA (`@anacatavc/amiga-ia`)**. It manages the installation, diagnosis, domain packs, receipts, and platform runtime extensions across **Anthropic Claude Code**, **Google Antigravity**, and **OpenAI Codex**.

---

## 1. Installation

Install `@anacatavc/amiga-ia` globally via the NPM package registry:

```bash
npm install -g @anacatavc/amiga-ia
```

Verify your installation:

```bash
ami --version       # or: node bin/setup.js
ami list            # displays the ecosystem catalog and local assistant status
```

> [!NOTE]
> `ami` and `amiga-ia-setup` point to the exact same CLI binary. You can use whichever command fits your workflow.

---

## 2. Command Reference

| Command | Alias | Description |
| :--- | :--- | :--- |
| `ami` | `amiga-ia-setup` | Opens the interactive setup wizard menu. |
| `ami install` | - | Interactive assistant and pack configuration wizard. For Claude Code it installs one plugin per selected pack and migrates an earlier install. |
| `ami list` | `ami ls` | Lists all Domain Packs (`essential`, `cleanroom`, `discovery`, `data`, `ui`), runtime extensions, capabilities, and installed assistants. |
| `ami add <target>` | - | Activates an in-tree Domain Pack (`data`, `ui`, `cleanroom`, `discovery`; for Claude Code, installs its plugin) or installs an external Runtime Extension (`claude-mods`). |
| `ami remove <target>`| `ami rm <target>`| Deactivates an optional Domain Pack (`data`, `ui`, `cleanroom`, `discovery`) or removes a Runtime Extension (`claude-mods`). |
| `ami doctor` | `ami --doctor` | Audits system health, version manifests, Claude Code plugins, YAML frontmatter integrity, hooks, rules, and runtime extensions. |
| `ami uninstall` | `ami u` | Cleanly purges Amiga IA capabilities, rules, and hook configurations from all assistants. For Claude Code it uninstalls the plugins and the marketplace. |

---

## 3. Domain Packs & Runtime Extensions

Amiga IA organizes its **37 capabilities** (12 subagents and 25 declarative skills) and external platform mods into logical packages defined in `registry/packs.json`:

```text
AMIGA IA Ecosystem
│
├── In-Tree Domain Packs (Portable, Declarative Markdown Skills & Agents)
│   ├── essential   (Core baseline: 7 agents, 16 skills — mandatory)
│   ├── cleanroom   (Double-blind TDD: ami-orchestrate-cleanroom, ami-cleanroom-arbiter, ami-cleanroom-builder, ami-cleanroom-tester)
│   ├── discovery   (ami-discover-ai-agents, ami-discover-automations)
│   ├── data        (Analytics & SQL: ami-data-scientist, ami-optimize-sql, ami-build-dashboard)
│   └── ui          (UI/UX: ami-ui-builder, ami-design-ux, ami-prototype-ui, ami-audit-ui-consistency, ami-generate-icons)
│
└── Runtime Extensions (Platform-Specific Host Plugins)
    └── claude-mods (6 TypeScript/ESM mods for Claude Code CLI)
```

### Claude Code Plugins

For Claude Code, `ami install` does not copy skills or agents and does not edit hooks in `~/.claude/settings.json`. It registers the `amiga-ia` marketplace (the installed package folder) through the `claude` CLI and installs one plugin per selected pack ([ADR-028](adr/028-claude-code-native-plugin-distribution.md)):

| Pack | Plugin |
| :--- | :--- |
| `essential` | `amiga-ia` |
| `cleanroom` | `amiga-ia-cleanroom` |
| `discovery` | `amiga-ia-discovery` |
| `data` | `amiga-ia-data` |
| `ui` | `amiga-ia-ui` |
| (hooks) | `amiga-ia-hooks` |

The hooks ship in their own plugin, `amiga-ia-hooks` ([ADR-029](adr/029-optional-claude-hooks-plugin.md)). It is installed by default: the wizard asks, and `--no-hooks` leaves it out non-interactively. The choice is remembered for later installs, and declining removes a hooks plugin already installed. The optional plugins depend on `amiga-ia`. Skills and agents are namespaced by plugin, for example `/amiga-ia:ami-plan-feature` or the agent `amiga-ia-cleanroom:ami-cleanroom-builder`. The rules block that `ami` writes into `~/.claude/CLAUDE.md` uses the namespaced names. The installer does not ask for a hooks engine for Claude Code.

Requirements and behavior:
- The `claude` CLI must be on `PATH`. If it is missing, `ami install` warns and leaves any earlier install untouched.
- On the first plugin install, an earlier install is migrated: Amiga IA copies in `~/.claude/skills` and `~/.claude/agents`, hook scripts in `~/.claude/hooks`, and Amiga IA hook entries in `~/.claude/settings.json` are removed. `settings.json` is first copied to `settings.json.amiga-backup` if no backup exists. Your own hooks and skills are kept.
- On an install that predates plugins, `ami add` and `ami remove` ask you to run `ami install` first.
- Without the wizard, you can install directly:

```bash
claude plugin marketplace add AnaCataVC/amiga-ia
claude plugin install amiga-ia@amiga-ia
```

### Managing Domain Packs (`ami add` / `ami remove`)

Domain Packs are packaged directly inside `@anacatavc/amiga-ia`. Activating or removing them requires no network download: Claude Code installs the pack's plugin from the package folder, and the other assistants copy files:

```bash
# Activate the Data & Analytics pack across installed assistants:
ami add data

# Activate the UI & UX Engineering pack:
ami add ui

# Deactivate an optional pack:
ami remove data

# Scope add/remove to some assistants only (claude, antigravity, codex):
ami add data --assistants claude
ami remove ui -a antigravity,codex
ami remove cleanroom --assistants codex

# Choose different packs per assistant at install time:
amiga-ia-setup -a claude,antigravity -y --packs claude=essential,ui --packs antigravity=essential
```

Pack selection is stored per assistant in its install receipt. A later install without `--packs` keeps each assistant's previous selection, and an interactive install asks whether to use the same packs for every assistant. Some packs delegate to optional packs (`uses` in `registry/packs.json`). When one of those is not installed for an assistant, the installer prints a warning, and the delegating steps fall back to inline work.

> [!IMPORTANT]
> The `essential` pack provides foundational software engineering, testing, git hygiene, review, release, and documentation capabilities. It is mandatory and cannot be removed individually; use `ami uninstall` if you wish to detach Amiga IA completely. Every other pack (`cleanroom`, `discovery`, `data`, `ui`) can be deselected per assistant, for example `--packs claude=essential,ui` or `ami remove cleanroom --assistants codex`.

> [!NOTE]
> `cleanroom` and `discovery` were split out of `essential`. Installs made before the split keep both selected until you remove them.

### Managing Claude Code Runtime Extensions (`ami add claude-mods`)

`claude-mods` connects Amiga IA to **`AnaCataVC/ami-claude-mods`**, installing every mod in that repository into `~/.claude/mods/`:
* `child-sessions`: Inbox above the prompt for messages from other sessions and subagents.
* `cleanroom-guard`: Host-level isolation for double-blind Cleanroom TDD.
* `hooks-viewer`: Side pane listing the configured hooks and loaded mods.
* `orchestrate-plan`: Live pane with the progress of the nearest `plan.md`.
* `quota-pace`: Paces the weekly usage limit across workdays in the status line.
* `session-share`: Share of the 5-hour and 7-day quota spent in the current session.
* `undelegated-reads`: Circuit breaker enforcing delegation of mechanical reads to subagents.

```bash
# Install the Claude Code mods into ~/.claude/mods/:
ami add claude-mods

# Remove the mods from ~/.claude/mods/:
ami remove claude-mods
```

---

## 4. Diagnostic & Health Verification (`ami doctor`)

Run `ami doctor` to verify configuration integrity at any time:

```bash
ami doctor
```

The diagnostic tool asserts:
1. **Version Parity:** Asserts that all installed environments match the executing package version.
2. **Registry Updates:** Checks NPM registry for newer package releases.
3. **Plugin Integrity:** Compares the Claude Code plugins installed through the `claude` CLI with the selected packs, and warns about Amiga IA copies left in `~/.claude/skills` or `~/.claude/agents`. For Antigravity, confirms `~/.gemini/config/plugins/amiga-ia` manifests, assets, and icons exist.
4. **Frontmatter Integrity:** Scans all 25 skills and 12 subagents to assert standard YAML metadata (`name:`, `description:`, `allowed-tools:`, write permissions, and subagent delegation).
5. **Hooks Syntax & Safety:** Validates `settings.json` and the Antigravity and Codex `hooks.json` files. Warns about Amiga IA hooks left in `~/.claude/settings.json`, which run twice next to the plugin, and recommends `ami install`.
6. **Rules Ingestion:** Checks delimited blocks in `CLAUDE.md`, `AGENTS.md`, and `rules/ami-rules.md`.
7. **Runtime Extensions (Claude Code):** Audits installed mods in `~/.claude/mods/`.

---

## 5. Uninstallation

To cleanly detach Amiga IA from your development workstation:

```bash
# 1. Uninstall the Claude Code plugins and marketplace, and remove copied capabilities, rules, and hook injections:
ami uninstall

# 2. Purge the global CLI package:
npm uninstall -g @anacatavc/amiga-ia
```
