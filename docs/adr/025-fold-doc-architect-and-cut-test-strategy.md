# 25. Fold ami-doc-architect into ami-manage-docs and Remove ami-design-test-strategy

Date: 2026-12-02

## Status

Accepted. Partially supersedes [ADR-002](002-multi-skill-subagent-orchestration.md) for documentation work.

## Context

A redundancy audit of the catalog found two components that added routing ambiguity and description tokens without adding capability.

- **`ami-doc-architect`**:
  - ADR-002 created it to orchestrate a set of documentation skills. Those skills were later fused into `ami-manage-docs`, which left the agent as a wrapper around a single skill, the pattern ADR-002 itself names as an anti-pattern.
  - Its documentation standards section was a near-copy of the one in `ami-manage-docs`.
  - Its threshold-gated fan-out duplicated the fan-out section that `ami-manage-docs` already has.
- **`ami-design-test-strategy`**:
  - Its body was generic test-strategy guidance (pyramid ratios, mocking, CI tiers) with no procedure, persistence path, or gate that a capable model would otherwise miss.
  - Its one project-specific rule, deciding which modules need Cleanroom TDD versus standard tests, already lives in the execution methodology partition of `ami-plan-feature` and in the qualification gate of `ami-orchestrate-cleanroom`.

## Decision

1. Remove `agents/ami-doc-architect.md`. Before removing it, move its only unique rule into `ami-manage-docs`: honor a repository-declared boundary between in-repo documentation and external knowledge bases. `ami-manage-docs` keeps the per-module fan-out, now with a sequential fallback and an explicit gate-return rule for workers.
2. Remove `skills/ami-design-test-strategy/`. Test-strategy questions inside a feature go through `ami-plan-feature` (and `ami-tech-lead`). Generic testing questions need no skill.
3. Add both names to `registry/retired-names.json`, so the installer removes copies left by earlier releases.

## Consequences

- The catalog shrinks to 24 skills and 12 agents. Every session's capability index loses about 140 description tokens.
- Trigger eval cases that expected or rejected the removed components were re-targeted. The generic mocking question is now an abstention case.
- Installs that carried either component lose it on the next update.
