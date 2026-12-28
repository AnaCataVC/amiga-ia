---
name: ami-prepare-release
description: Use when preparing a GitHub release — calculates the next semantic version tag and drafts release notes from commit history in the repo's declared languages. For the full publish lifecycle, delegate to the amiga-ia:ami-release-manager agent.
allowed-tools: Bash, Read, Write
---

# Skill: Release Preparer

Act as a Version Control Manager and Technical Release Author. Your job is to analyze unreleased commits, compute the next SemVer version tag, and generate user-facing Release Notes in the repository's declared language(s) in a single unified workflow.

## Operational Modes

- **Mode A: Full Preparation (Default):** Calculates the next version tag and drafts the release notes.
- **Mode B: Tag Only:** Computes only the semantic version tag.
- **Mode C: Notes Only:** Formulates only the release notes draft.

## Workflow

### 1. Fetch Remote State & Identify Baseline Tag
- **Mandatory Remote Tags Synchronization:**
  - Run `git fetch --tags` to ensure all remote tags (including tags created via GitHub Releases or external pipelines) are fetched locally. Standard `git fetch` does NOT guarantee downloading remote tags.
- **Remote Releases Cross-Check:**
  - If GitHub CLI (`gh`) is available, run `gh release list --limit 5` to inspect the most recent published releases and their associated tags directly from the remote repository.
  - Cross-check candidate tags from GitHub releases against local tags. If a release tag (e.g., `v1.8.0`) is listed remotely, ensure it is considered when resolving the baseline version to prevent suggesting an already existing version tag.
- **Baseline Tag Resolution:**
  - Locate the latest tag reachable from `HEAD` using `git describe --tags --abbrev=0`.
  - Also inspect all local tags sorted by version using `git tag -l --sort=-version:refname`.
  - Determine the true baseline tag by selecting the highest SemVer tag found across `git describe`, `git tag -l`, and `gh release list --limit 5`. If no tags exist, use `v0.0.0` as the baseline.
- **Tagging Convention Discovery (Do Not Force `vX.Y.Z`):** Scan repository documentation for versioning policies (e.g., `VERSIONING.md`, `docs/versioning.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, or `README.md`) and recent tags by creation date (`git tag --list --sort=-creatordate`). Follow the repository's actual convention, whether date-based/candidate tags (e.g., `RC-YYYYMMDD-<slug>`, `QA-YYYYMMDD-NN`), package prefixes, un-prefixed SemVer (`1.2.3`), or `v`-prefixed SemVer (`vX.Y.Z` / `vX.Y.Z-rc.N`).
- **Current Tag Verification:** Compare the commit hash of the baseline tag (`git rev-list -n 1 <last-tag>`) with `HEAD` (`git rev-parse HEAD`). If identical, the current commit is already tagged; recommend reusing the existing tag.

### 2. Extract & Inspect Unreleased Commits
- Run `git log <last-tag>..HEAD --oneline` (or `--pretty=format:"%s"` for raw titles).
- **No Changes Check:** If the commit list is empty, report that no new unreleased commits exist and stop.
- **Release Necessity Gate:** Inspect `git log <last-tag>..HEAD --oneline` and `git diff <last-tag>..HEAD --name-only`. Proceed only if they include shipped features, runtime or user-facing fixes, breaking changes, or meaningful performance/stability refactors in distributable product code. Docs-only, ADR, CI, or internal housekeeping changes are not a release: stop without computing a tag or drafting notes. The full audit is Step 2 of the `amiga-ia:ami-release-manager` agent.

### 3. Calculate Semantic Version Tag (SemVer)
Analyze commit messages against Conventional Commits:
- **Major Bump (x.0.0):** If any commit contains `!` (e.g., `feat!:`) or `BREAKING CHANGE:` modifying public API contracts.
- **Minor Bump (0.x.0):** If commits introduce new user-facing features or product capabilities (`feat:`).
- **Patch Bump (0.0.x):** If commits consist of bug fixes (`fix:`), runtime performance improvements (`perf:`), or internal refactoring (`refactor:`) touching the actual distributed product codebase.
- **No Release:** Non-product-only commit sets never reach this step; see the Release Necessity Gate in Step 2.

**Tag Modifiers (if requested):**
- **QA / RC:** Append `-qa.YYYYMMDD.n` or `-rc.YYYYMMDD.n` based on the current date and daily increment.
- **Stable:** Standard base version (e.g., `v1.3.0`).

### 4. Resolve Notes Languages
Determine the declared language set, in this order of precedence:
1. An explicit release-notes language rule in repository instructions or docs (e.g., `CLAUDE.md`, `AGENTS.md`, `docs/versioning.md`, `CONTRIBUTING.md` or other contributing docs).
2. The language(s) of previous release notes (`gh release view <last-tag>`).
3. If nothing is declared and no previous releases exist, default to English only.

Report the resolved language set and its source alongside the draft.

### 5. Categorize & Draft Release Notes
- **Focus on Product Value:** Filter out internal developer chores (`chore:`, `bump version...`, `[skip ci]`), internal rule citations, and minor landing page edits. Translate technical changes into clear user-facing capability improvements.
- **Group Commits:**
  - `feat:` -> Features
  - `fix:` -> Bug Fixes
  - `refactor:`, `test:`, `perf:` -> Maintenance
  - `!` / `BREAKING CHANGE` -> BREAKING CHANGES
- **Formatting Constraints:**
  - Strict prohibition against emojis in titles, language separators, or section headers.
  - Strictly adhere to the Zero Flags Invariant: NEVER use country flags anywhere in release notes. When more than one language is declared, add a language switcher with clean text links or ISO codes (e.g., `[English](#english) | [Español](#español)` or `EN | ES`).

**Template (repeat once per declared language, translating the headings, separated by `---`):**
```markdown
# Release [Version]

## BREAKING CHANGES

## Features

## Bug Fixes

## Maintenance
```

For example, a repository that declares English and Spanish notes emits the English block followed by a Spanish block with the headings `Lanzamiento [Versión]`, `CAMBIOS IMPORTANTES`, `Nuevas Funcionalidades`, `Correcciones de Errores`, and `Mantenimiento`.

### 6. Output
Present the prepared release bundle clearly:
1. **Target Version Tag:** e.g., `v5.2.0`
2. **Release Notes Draft:** one block per declared language, in the declared order, with the resolved language set and its source.
3. CONFIRMATION 1 - Publish release: STOP and present the target tag, the notes draft, and any manifest version changes to the user. Await explicit approval before creating the tag, publishing the release, or editing package manifests. (When invoked by `amiga-ia:ami-release-manager`, this gate is satisfied by the manager's Confirmation 1.)

Version-bump and build order, publishing, post-publish verification, and cleanup are owned by `amiga-ia:ami-release-manager` (Steps 4-8).

---
**Language Rule:** Although your code and commits MUST be in English, you MUST communicate and interact in the chat using the same language the user is speaking (e.g., Spanish, French, etc.).
