# 27. Split Cleanroom and Discovery out of the Essential Pack

Date: 2026-12-02

## Status

Accepted. Builds on [ADR-022](022-ecosystem-topology-domain-packs-and-runtime-extensions.md) and [ADR-024](024-per-assistant-pack-selection-and-pack-uses.md).

## Context

`essential` is mandatory, and it carried about 80% of the description tokens that every session loads into its capability index. Two of its groups are self-contained and used much less often than the git, review, and quality core:

- **Cleanroom TDD:** `ami-orchestrate-cleanroom` and the arbiter, builder, and tester agents.
- **Discovery:** `ami-discover-ai-agents` and `ami-discover-automations`.

The git-flow components stay in `essential`, because hooks, the installed rules, and AGENTS.md rule 13 reference `ami-ship-change` and its validators.

## Decision

1. `registry/packs.json` gains two packs, `cleanroom` and `discovery`. Both are `default: true`, so a fresh install has the same capabilities as before. Users save tokens by deselecting them per assistant (ADR-024).
2. Both packs declare `splitFrom: "essential"`.
   - Every receipt write now records `knownPacks`, the pack list that existed at that moment.
   - When the installer reads a receipt that selects `essential` but does not list a split pack in `knownPacks`, it keeps that pack selected. This covers every receipt written before this change.
   - Updating therefore never silently removes capabilities a user already had.
   - Once a receipt knows the pack, a deselection sticks, including one made through `ami remove`.
3. `essential` declares `uses: ["ui", "data", "cleanroom", "discovery"]`, `cleanroom` uses `ui`, and `ui` uses `cleanroom`. Every reference that crosses into an optional pack states an inline fallback, and the test from ADR-024 enforces the `uses` declarations.

## Consequences

- Deselecting both packs removes 1 skill and 3 agents (`cleanroom`) and 2 skills (`discovery`) from an assistant's index.
- When Cleanroom is not installed, `ami-plan-feature` and `ami-tech-lead` fall back to writing tests first from the frozen contract. When Discovery is not installed, `ami-repo-auditor` skips its automation worker and reports the gap.
- Any future split reuses `splitFrom`. No new migration code is needed.
