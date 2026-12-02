# 24. Per-Assistant Pack Selection and Declared Cross-Pack Uses

Date: 2026-12-02

## Status

Accepted. Extends [ADR-022](022-ecosystem-topology-domain-packs-and-runtime-extensions.md).

## Context

ADR-022 introduced domain packs (`essential`, `data`, `ui`), but the installer applied one selection to every assistant. A user who wants the UI pack only in Claude Code had to install it everywhere. `ami add` and `ami remove` likewise touched every installed assistant.

Some prompts in one pack also name components that ship in another optional pack. For example, `ami-pr-reviewer` (essential) names `ami-optimize-sql` (data), and `ami-build-dashboard` (data) names `ami-ui-builder` (ui). With that pack absent, the prompt pointed at a capability that did not exist, and nothing warned the user.

## Decision

1. **Selection is per assistant.**
   - `--packs <assistant>=<packs>` (or `<assistant>:<packs>`) scopes a selection to one assistant. A plain `--packs` value applies to every assistant that has no scoped value.
   - An interactive install asks whether to use the same packs for all assistants.
   - A non-interactive install with no flag reuses the selection that the assistant's receipt (`.amiga-version.json` `installedPacks`) records, falling back to the default packs.
   - Assistant aliases (`gemini`, `agy`) normalize to `antigravity`.
2. **`ami add` and `ami remove` accept `--assistants` / `-a`.** These limit the change to the named assistants.
3. **Packs declare `uses`.**
   - In `registry/packs.json`, `uses` lists the optional packs that a pack delegates to.
   - After an install, add or remove, the installer warns about every pack in `uses` that is missing for that assistant.
   - `tests/packs_and_cli.test.js` derives the actual cross-pack `ami-*` references from the prompts and fails if any of them is not declared.
4. **Cross-pack references are conditional.** Every prompt that names a component from an optional pack also states the inline fallback to use when that pack is not installed.

## Consequences

- Each assistant can carry a different capability set without editing files by hand. Re-running the installer no longer resets a narrowed selection.
- Adding a cross-pack reference to a prompt now requires updating `uses` as well. The test enforces this.
- `essential` stays mandatory and is always first in every selection. Splitting it into smaller packs is a separate decision.
