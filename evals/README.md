# Amiga IA — Skill & Agent Evaluation Suite

This directory contains the two live evaluation layers for Amiga IA skills and autonomous agents, kept strictly outside `skills/` so evaluation datasets are never packaged into NPM releases or copied into user `$HOME` directories.

## 1. Trigger & Routing Evals (`evals/triggers/`)

Evaluates routing accuracy across **all 25 skills, 13 agents, and an `abstention` (no-skill) class** in English and Spanish, including hard-negative collision families (`pr-review`, `quality-audit`, `testing-cleanroom`, `git-release`, `ux-ui`, `data-sql`, `planning-research`, `docs-discovery`).

```bash
# Offline schema & 100% catalog coverage validation (runs in CI at $0)
npm run eval:validate

# Live LLM routing evaluation (requires OPENAI_API_KEY or ANTHROPIC_API_KEY)
npm run eval:triggers
```

## 2. Behavioral & Trajectory Evals (`evals/behavioral/`)

Evaluates headless, zero-network execution invariants using cross-platform normalized tool matchers (`view_file` | `read_file` | `Read` | `Skill`, `Edit` | `Write` | `replace_file_content`, `Bash` | `run_command`), state postconditions (`git status --porcelain`), `CONFIRMATION` gate compliance, and **`Pass^k`** consistency for safety invariants.

```bash
# Validate scenarios & run grader unit self-tests (runs in CI at $0)
node evals/behavioral/run-behavioral-evals.js --self-test

# Grade an exported agent trajectory JSON against a scenario
node evals/behavioral/run-behavioral-evals.js --scenario beh-review-self-pr-findings-only --trajectory path/to/trajectory.json
```
