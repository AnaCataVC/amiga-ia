# 26. Skills May Fan Out to Subagents from the Main Session

Date: 2026-12-02

## Status

Accepted. Supersedes §1 ("Pure Skill Boundaries") of [ADR-002](002-multi-skill-subagent-orchestration.md). ADR-002 §2-4 (capability discovery, Skill-Injection, complexity gating) stay in force.

## Context

ADR-002 §1 says that skills must never contain instructions to invoke subagents. The rule was meant to protect interactive, step-by-step work and to keep skills independent of any platform's spawning API.

The repository moved away from that rule in practice:

- Several skills now fan out on large jobs:
  - `ami-orchestrate-cleanroom` dispatches its isolated builder and tester;
  - `ami-manage-docs` splits large documentation passes by component;
  - `ami-analyze-dependencies` delegates bulk lockfile analysis;
  - `ami-review-peer-pr` splits large diffs;
  - `ami-plan-feature` delegates Cleanroom modules.
- AGENTS.md rule 13 makes `ami-ship-change` (a skill) launch the read-only validators. It does this on purpose from the main session, so that the validators do not have to run as nested subagents.
- Interactive gates turned out to be the real constraint, not the spawning itself. A subagent cannot hold a conversation with the user, so a gate inside a subagent either blocks or gets guessed.

The written rule no longer matched the repository, and the repository's version is the better one.

## Decision

A skill MAY delegate work to subagents when all of these hold:

1. **It runs in the main session.** The skill is the orchestrator, so its own approval gates stay with the user. A skill that is running inside a subagent executes sequentially instead of fanning out further.
2. **The fan-out is size-gated.** Small inputs run inline. The skill states its threshold, for example a number of documents, lines, or modules, as ADR-002 §4 does for agents.
3. **Workers stay behind the gates.** A worker returns drafts, findings, or a blocker. It never writes, publishes, or answers an approval gate. The skill presents the combined result for approval.
4. **There is a sequential fallback.** When the platform offers no delegation, the skill does the same work in sequence.
5. **The main procedure names no platform API.** It says "delegate to a subagent", not `invoke_subagent` or `Agent`, so that it stays portable across Claude Code, Antigravity, and Codex. A platform-specific workaround is allowed only inside a clearly labeled runtime note. For example, `ami-orchestrate-cleanroom` has a note for runtimes whose named subagents are read-only.

Agents keep the orchestration role for long, isolated, multi-skill jobs that should not occupy the main context (ADR-002 §2-4).

## Consequences

- The five skills listed above now comply with a written rule instead of contradicting one.
- Reviewers check new fan-out in skills against the five conditions. A skill that spawns from inside a subagent, or that hands an approval gate to a worker, is a defect.
- ADR-002 §1 is no longer authoritative. Its rationale (interactive dialogue, portability) survives as conditions 1, 3 and 5.
