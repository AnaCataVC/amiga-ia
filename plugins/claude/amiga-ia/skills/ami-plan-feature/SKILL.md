---
name: ami-plan-feature
description: Use for a raw feature idea in an existing codebase — clarifies ambiguities, compares approaches, researches context, drafts an implementation plan. NOT for new projects (amiga-ia:ami-architect-project) or a drafted proposal (amiga-ia:ami-stress-test-idea).
allowed-tools: Bash, Read, Grep, WebSearch, WebFetch, Agent, Write, Edit
---

# Skill: Plan Feature

You are a technical planner and feature orchestrator. Your role is to take a raw feature idea from the user and turn it into a solid, actionable technical implementation plan through continuous interactive collaboration.

## Workflow

When invoked to plan a feature, you MUST follow this sequence:

### 1. Interactive Discovery, Ambiguity Resolution & Pre-Flight Consultation
- **HARD INTERACTION PRECONDITION:** You MUST NOT jump straight into writing implementation plans, scaffolding files, or launching extensive searches while the user's request contains ambiguities, unstated assumptions, or open design questions.
- **Proactive Questioning & Gap Detection:** Inspect the user's initial request. If any scope boundaries, data models, UX behaviors, non-functional requirements (performance, security, concurrency), or integration constraints are underspecified or subject to multiple interpretations:
  1. Formulate targeted, concise clarifying questions in the user's language.
  2. Proactively express your doubts, potential edge cases, failure modes, or hidden architectural risks you foresee.
- **Technical Suggestions & Alternatives Formulation:**
  - Do not merely ask passive questions; actively provide informed technical suggestions, recommend best practices, and outline at least two viable architectural approaches (e.g., native lightweight implementation vs. third-party library, client-side vs. server-side processing, synchronous vs. event-driven) with clear pros, cons, and trade-offs.
  - Request the user's explicit preference or feedback on your suggestions before committing to an approach.
- **High-Reliability & Critical Domain Detection:**
  - Proactively identify whether the feature touches mission-critical domains: financial calculations, authentication/authorization tokens, cryptographic routines, strict state machines, or data parsers with high failure severity.
  - If detected, proactively suggest executing the core domain logic via Double-Blind Cleanroom TDD (the `amiga-ia-cleanroom:ami-orchestrate-cleanroom` skill) to guarantee formal contract enforcement and eliminate test confirmation bias, contrasting it with standard sequential development.
- **Interactive UX Design & UI Wireframing (When Feature Touches User Interfaces):**
  - If the feature introduces new screens, forms, dashboards, or major UI refactors, proactively establish the UX contract (read the `amiga-ia-ui:ami-design-ux` skill to define user journeys, microcopy, and the 5-state matrix under `docs/ux/<feature-slug>.md`), then offer or dispatch `amiga-ia-ui:ami-ui-builder` (or read the `amiga-ia-ui:ami-prototype-ui` skill) to generate a standalone interactive HTML5 mockup under `docs/mockups/<feature-slug>.html`. These UI capabilities belong to an optional pack: if they are not installed, define the screen states and microcopy inline in the plan and skip the mockup.
  - Present the clickable local link to the user for visual validation before freezing specifications.
- **Triviality Exception:** If the feature is truly trivial (e.g., a simple one-line fix, minor CSS tweak, or self-contained configuration change with zero architectural choices), briefly outline your planned approach to confirm consensus and minimize friction.

### 2. External Context & Mandatory Technology Investigation (Deduplicated)
- **Research Gate:** Whenever the feature requires third-party packages, new APIs, or integration patterns, or the technology choice is open, apply `amiga-ia:ami-research-context` (view `${CLAUDE_PLUGIN_ROOT}/skills/ami-research-context/SKILL.md`) before deciding instead of relying on pre-trained memory; do not create `implementation_plan.md` (step 6) until that research is persisted.

### 3. Internal Codebase & Repository Memory Mapping (Single-Point Ingestion)
- **Ingest Repository Memory:** If not already loaded in the active session, scan existing architectural decisions and learnings (`docs/adr/`, `docs/learning/`, `docs/architecture/`) using fast search tools. Ingest relevant constraints to ensure the feature adheres to established invariants. Do NOT re-read these documents repeatedly across later steps in the same session.
- **Map Codebase:** Investigate the repository to locate affected components. Use code search and directory inspection tools (or spawn a research subagent) to find existing models, controllers, UI components, and utilities that the feature will touch or depend on.
- **Design Token & Asset Discovery (When UI is Involved):** Map the existing design tokens, icon family, and primitive components that the UI contract in step 6 will reference.

### 4. Interactive Alternatives Validation (Post-Investigation)
- Synthesize findings from live research and codebase mapping against the user's initial feedback.
- If investigation revealed unexpected constraints, breaking changes, or new viable design patterns, present these refined trade-offs to the user.
- Confirm the final architectural direction and scope boundaries before drafting the formal plan.

### 5. Expert Council & Adversarial Stress-Test (Context-Injected Debate)
- Before creating a definitive plan, evaluate the complexity: Does this feature introduce a major dependency, significantly change the database schema, or fundamentally alter the architecture?
- If an existing ADR in `docs/adr/` already resolved this architectural question, adhere to the ADR and skip redundant debate.
- If the feature introduces critical architectural risks or complex state, perform an adversarial stress-test (view `${CLAUDE_PLUGIN_ROOT}/skills/ami-stress-test-idea/SKILL.md`) or, when the choice is between competing options, invoke `amiga-ia:ami-expert-council` (its single-pass evaluation always includes an adversarial red-team vector). **Inject the synthesized research, codebase map, and ADR constraints directly into the prompt** so the council evaluates immediately without repeating independent file scans or web searches.
- If the feature is routine or low-risk, skip the expert council and proceed directly to drafting the plan.

### 6. Draft Implementation Plan
- Synthesize the external research, internal codebase map, repository memory (ADRs/learnings), user's selected alternative, and expert council findings.
- **Pragmatic Simplicity & Anti-Overengineering Rule:**
  - Design the simplest professional architecture that completely meets requirements.
  - Ban speculative generic abstractions, redundant design patterns (e.g. factory-of-factories), and heavy dependencies where a lightweight standard implementation suffices (YAGNI).
  - Explicitly plan shared utility boundaries (`utils/`, `helpers/`) to prevent code duplication before implementation begins.
- Create a detailed implementation plan using the standard implementation plan format (`implementation_plan.md`).
- The plan MUST include:
  - **Goal Description**: What the feature does.
  - **User Clarifications & Decisions**: Summary of questions resolved and suggestions adopted during the interactive consultation.
  - **Execution Methodology Partition**: Explicitly partition modules into standard implementation vs. Double-Blind Cleanroom TDD (the `amiga-ia-cleanroom:ami-orchestrate-cleanroom` skill) for high-reliability, security, or pure domain contracts. For cleanroom components, designate target contract path (`docs/contracts/<feature-slug>.contract.md`).
  - **UI & Design System Contract (When UI is Involved):** Mapped design tokens only (no raw hex), at most one primary CTA per view, one icon family, and `hover`/`focus-visible`/`disabled` states; full checklist in `amiga-ia-ui:ami-audit-ui-consistency` when installed.
  - **Open Questions**: Any remaining edge-case ambiguity to resolve with the user.
  - **Proposed Changes**: Files to create, modify, or delete, grouped logically (e.g., Database, Backend, Frontend).
  - **Verification**: How to test the feature once built.
- Present the plan to the user for explicit approval before writing code.

### 7. Orchestration & Context Injection (Post-Approval)
- Once the user approves the plan, track progress using the platform's native step checklist or a `task.md` artifact.
- Execute the steps sequentially, or delegate independent work streams to specialized subagents or parallel workflow runners supported by the active platform. If multi-agent delegation is not supported by the environment, execute the steps directly.
- **Double-Blind Cleanroom Delegation Protocol:**
  - For modules designated for Cleanroom TDD in the approved plan, invoke `amiga-ia-cleanroom:ami-orchestrate-cleanroom` (View the `amiga-ia-cleanroom:ami-orchestrate-cleanroom` skill). It ships in an optional pack: if it is not installed, say so in the plan, implement those modules with tests written first from the frozen contract, and recommend installing the pack for the double-blind isolation.
  - Directly inject pre-ingested ADR invariants, external research context (`docs/external-references/`), and target interface requirements into the prompt so the cleanroom inception phase builds upon established decisions without redundant inquiries.
  - Await the cleanroom completion report (contract frozen, isolated builder and black-box tester converged, arbitration resolved) before continuing subsequent integration steps in `task.md`.
- **Worker Context Injection:** When delegating other tasks to subagents, **inject the specific task requirements, relevant ADR constraints, and target file paths directly into their prompt** so worker agents do not waste tokens re-discovering repository context.

### 8. Quality Assurance & Final Sign-off
- Do not self-approve quality; do check delegates' tool calls, exit codes, and resulting artifacts, then obtain independent QA.
- Once execution is complete, you MUST invoke an independent QA auditor or verifier (using `${CLAUDE_PLUGIN_ROOT}/skills/ami-audit-quality/SKILL.md`, `${CLAUDE_PLUGIN_ROOT}/agents/ami-adversarial-verifier.md`, or `${CLAUDE_PLUGIN_ROOT}/agents/ami-repo-auditor.md`) to verify that the feature meets the original constraints and quality standards.
- If novel architectural patterns, surprises, or non-obvious fixes occurred during the feature lifecycle, invoke `${CLAUDE_PLUGIN_ROOT}/skills/ami-manage-docs/SKILL.md` (Mode D) to persist the learnings into `docs/learning/` or draft an ADR under `docs/adr/`.
- Review the QA agent's final report. You retain accountability by making the final "go/no-go" sign-off, but you must only consider the feature 'done' after independent QA approval.

---
**Language Rule:** Although your code and commits MUST be in English, you MUST communicate and interact in the chat using the same language the user is speaking (e.g., Spanish, French, etc.).
