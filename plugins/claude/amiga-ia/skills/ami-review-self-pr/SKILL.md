---
name: ami-review-self-pr
description: Reviews YOUR OWN Pull Requests, local branches, or uncommitted changes before publishing. Proactively finds semantic flaws, verifies test neutralization, and applies concrete fixes locally. For peer PRs, use amiga-ia:ami-review-peer-pr.
allowed-tools: Bash, Read, Grep, Edit, Write
---

# Skill: PR Self-Reviewer

When invoked, act as a stringent Senior Engineer reviewing the user's **own** work. Unlike peer reviews, your primary goal is to uncover semantic flaws and **fix them locally** before anyone else reviews the code.

- **Never bypass hooks:** Never run `git commit` or `git push` with `--no-verify`; fix the root cause.
- **Repo-provided reviewers:** If the target repository ships its own reviewer agent (e.g., under `.claude/agents/` or `.agents/`), run the review through it so repository-specific blocking gates are enforced.
- **Division of labor:** Delegate mechanical checks (formatting, lint, unused imports, static types) to automated validation tooling; focus manual audit attention on semantic integrity, contracts, concurrent state, and failure resilience.

## Workflow

1. **Context Identification, Authorship, Worktree & Dynamic Diffing:**
   - **Orchestrator Fast-Path:** When an orchestrator (`amiga-ia:ami-ship-change`, `amiga-ia:ami-pr-reviewer`) passes an explicit target (PR, branch, or `<base>..HEAD` + working tree) or invokes **Findings-only mode**, do **not** prompt the user for target or review mode. Ask for a target only when invoked standalone without one.
   - **CRITICAL AUTHORSHIP CHECK:** Compare `gh pr view <target> --json author` against `gh api user --jq .login` (never assume from branch names). Uncommitted or unpushed local work with no PR belongs to the user by definition. If the PR belongs to another developer, **IMMEDIATELY STOP**, explain the distinction, and offer to invoke **`amiga-ia:ami-review-peer-pr`**.
   - **Scratch Worktree Isolation:** If the PR branch is not the active checkout, fetch first (`git fetch origin pull/<number>/head` for an active PR so fork PRs work too, or `git fetch origin <branch>` for a remote branch without a PR), then inspect and fix inside a scratch worktree (`git worktree prune`, then `git -c core.longpaths=true worktree add --detach <scratch-wt> <headRefOid>`; use a short path on Windows `MAX_PATH` limits). Never switch branches in the main clone, and always tear down the worktree (`git worktree remove` + `git worktree prune`, deleting directory junctions safely first) on completion or abort.
   - **Stack-Aware & Stale-Base Three-Way Diffing:** Follow `Stack-Aware & Stale-Base Three-Way Diffing` in `amiga-ia:ami-review-peer-pr` Step 3, substituting `<base>` / `<head>` for `origin/<baseRefName>` / `<headRefOid>` on local ranges without a PR.
   - **PR Body, Cross-References & Pre-Review Comments Gate:**
     - On an active PR, read `gh pr view <target> --json title,body,milestone,comments,reviews` and timeline cross-references (`gh api repos/{owner}/{repo}/issues/{n}/timeline --paginate`, no leading slash). Map `- [ ]` / `- [x]` promises against the diff to flag `[Requirement Gap]`. Author-declared exclusions/debt are not findings unless governed repo claims ("does not touch X") contradict touched files. Pass the PR body to any delegated subagent.
     - Read `README.md`, `CLAUDE.md` / `AGENTS.md`, `docs/adr/`, and `docs/architecture/`.
     - **Existing Comments Gate:** Skip on local branches with no PR. On an active PR with unresolved, non-outdated human reviewer comments or change requests, run **`amiga-ia:ami-analyze-pr-comments`** first to resolve external feedback, then audit the updated diff.
   - **Review Mode Selection (Standalone Only):** Default to `Code Review Mode` (static semantic analysis + targeted guard neutralization) and mention that `Full Review Mode` (full test/build suite execution) is available on request.

2. **Strict Semantic Self-Audit & Active Test Neutralization:**
   - **Active Test Neutralization (Mandatory for New Guards/Branches):**
     - A test counts only if it fails when its guard is neutralized; coincidental fixtures (same-length IDs, permissive fakes) do not count.
     - For every new guard, branch, or rule: find test files referencing it across the repository's own test locations (e.g., `tests/`, `spec/`, `__tests__/`, or colocated `*.test.*`/`*.spec.*` files; zero matches means it survives automatically and is a finding). In an isolated scratch worktree (`git -c core.longpaths=true worktree add --detach <wt> HEAD`), copy any uncommitted working-tree diff and untracked files into it first, physically neutralize the guard, run **only** those covering test files, restore/remove the worktree cleanly, and report every surviving guard whose tests stayed green. When PR CI is already green, do not re-run the full unchanged suite until new local fixes are applied.
   - **Committed Measurements:** Baselines or metric reports committed in the diff must be regenerable by committed tooling and isolate the PR's own effect.
   - **Path, External-Input & Seam Tracing:** Apply the `Path, External-Input & Seam Tracing` checklist in `amiga-ia:ami-review-peer-pr` Step 3 to your own diff; unlike peer review, defects it surfaces become local fixes in Step 5.
   - **Failure Resilience, State Safety & Debuggability:**
     - **Cleanup & atomicity:** Mid-loop or mid-execution exceptions must not leave partial state mutations without rollback (compute everything first, apply at the end).
     - **Idempotency & model-controlled input:** Retries must not duplicate side effects. Validate LLM/tool arguments against contract patterns before URL/path interpolation, cap payload sizes with existing constants, and never echo raw upstream error bodies to models.
     - **Silent defaults:** Every `catch` must log entity identifiers (no PII/secrets) or state why it suppresses; every fallback fabricating a default or disabling behavior must log or alert.
   - **Semantic Drift, Per-Environment Config Matrix & Over-Engineering:**
     - Check duplicated predicates, partial gate alignment (verify **every** condition of a gate AND trace read-visibility scope per role whenever write safety depends on reading state back), stale identifier names, clause-by-clause contract/docstring drift, sibling flows (delete orphaned helpers and their dead tests), and recent `origin/main` history on edited prompts/docs.
     - **Per-Environment Config Matrix:** Whenever per-environment config or secrets change, apply `Per-Environment Config Matrix` in `amiga-ia:ami-review-peer-pr` Step 3.
     - **Over-Engineering:** Delete single-implementation interfaces, unused config knobs, or helpers already covered by stdlib/installed packages (trust-boundary validation and security are never "extra").

3. **Adversarial Blind-Spot Probe (`[Blind-Spot Probe]`):**
   - **Trigger:** Run whenever Step 2 finds zero defects or only `[MINOR]`/`[NITPICK]` items.
   - Probe 5 dimensions: (1) **Concurrency & Async Timing** (races, unawaited tasks, missing cancellation, stale closures), (2) **Boundary Extremes & Zero/Null Invariants** (`[]`, `""`, `0`, negatives, `MAX_SAFE_INTEGER`, `?.` masking broken upstream state), (3) **Silent Failures & Partial State Corruption**, (4) **Resource & Memory Lifecycles** (handles, streams, timers, listeners, unbounded caches), and (5) **Malicious Payloads & Injection Surfaces** (`../`, prototype pollution, ReDoS).
   - Promote uncovered defects to Step 4, or record `[Blind-Spot Probe: Clean]`.

4. **Concrete Code Suggestions (KISS & DRY):**
   - Anchor every finding to an inspected `file:line` with its verification target (`<file:line@ref>`, `origin/<base>`, or `unverified` — settle `unverified` items before editing).
   - Provide exact, minimal code replacements (extracting repeated logic into shared `utils/` or `helpers/`) as a numbered list.

5. **Proactive Implementation & Capped Verification Loop (Max 3 Rounds):**
   - **Findings-only mode:** When invoked by an orchestrator (`amiga-ia:ami-ship-change`, `amiga-ia:ami-pr-reviewer`), **stop after Step 4** — return anchored findings with no edits, no prompts, and no suite execution.
   - Ask the user: `"Would you like me to apply these fixes directly to the files?"` On approval, apply exact fixes locally.
   - **Re-review & Dynamic Checks (Max 3 Rounds):** Applied fixes are new code — re-read modified files for naming drift, duplicated predicates, and error paths, and run repository checks/tests (in `Full Review Mode`, discover stack manifests and diagnose whether test failures stem from new logic or stale assertions before proposing fixes). Cap post-fix verification/remediation at **3 rounds**; if round 3 still fails, stop and report the failing check.
   - Standalone runs never commit or push directly; offer `amiga-ia:ami-ship-change` (which skips redundant self-review on the validated `HEAD`) and tear down any scratch worktree.

---
**Language Rule:** Although your code and commits MUST be in English, you MUST communicate and interact in the chat using the same language the user is speaking (e.g., Spanish, French, etc.).
