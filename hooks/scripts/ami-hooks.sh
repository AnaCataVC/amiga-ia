#!/usr/bin/env bash
# ami-hooks.sh
# Unified execution hook script for Google Antigravity and Claude Code environments on POSIX (macOS/Linux).

# Claude Code reads stdout JSON (hookSpecificOutput.additionalContext) and ignores stderr on exit 0;
# Antigravity reads advisories from stderr. Without --platform, a payload with a string
# hook_event_name and no toolCall is treated as Claude Code.
event=""
platform="auto"
while [[ $# -gt 0 ]]; do
  case $1 in
    -e|--event)
      event="$2"
      shift 2
      ;;
    --platform)
      platform="$2"
      shift 2
      ;;
    --platform=*)
      platform="${1#--platform=}"
      shift
      ;;
    PreToolUse|PostToolUse)
      event="$1"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if [ -z "$event" ]; then
  exit 0
fi

# Read standard input
input=$(cat 2>/dev/null || echo "")
if [ -z "$input" ]; then
  exit 0
fi

claude_mode=0
if [ "$platform" = "claude" ]; then
  claude_mode=1
elif [ "$platform" = "auto" ]; then
  if echo "$input" | grep -E -q '"hook_event_name"[[:space:]]*:[[:space:]]*"' && ! echo "$input" | grep -q '"toolCall"'; then
    claude_mode=1
  fi
fi

advisories=""
advise() {
  if [ "$claude_mode" = "1" ]; then
    if [ -n "$advisories" ]; then
      advisories="$advisories"$'\n'"$1"
    else
      advisories="$1"
    fi
  else
    echo "$1" >&2
  fi
}

# Minimal JSON string escape in pure bash: the hook must not depend on node or jq.
json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\t'/\\t}"
  s="${s//$'\r'/\\r}"
  printf '%s' "$s"
}

if [ "$event" = "PreToolUse" ]; then
  # 1. Blocking wait detection
  if echo "$input" | grep -E -q '(sleep [0-9]+|gh run watch|docker compose up( |$))'; then
    advise "Notice: Blocking command detected. Consider running in background or using subagent orchestration."
  fi

  # 2. Secret and path check on commit/push
  if echo "$input" | grep -E -q '(git commit|git push)'; then
    if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
      diff_out=$(GIT_OPTIONAL_LOCKS=0 git diff --cached -U0 2>/dev/null || true)
      if [ -z "$diff_out" ]; then
        diff_out=$(GIT_OPTIONAL_LOCKS=0 git diff HEAD~1..HEAD -U0 2>/dev/null || true)
      fi

      if [ -n "$diff_out" ]; then
        # Check for credential patterns in added lines
        added_lines=$(echo "$diff_out" | grep -E '^\+[^\+]' || true)
        if [ -n "$added_lines" ]; then
          # Check for secrets
          if echo "$added_lines" | grep -v -E '(getenv|environ|process\.env|example|placeholder|pragma: allowlist secret)' | grep -E -q '(AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[0-9A-Za-z-]{10,}|gh[pousr]_[A-Za-z0-9]{36,}|AIza[0-9A-Za-z_-]{35})'; then
            echo "SECURITY BLOCK: Potential secret detected in git diff. Bypass with 'pragma: allowlist secret' if intentional." >&2
            exit 2
          fi

          # Check for local machine path leaks
          if echo "$added_lines" | grep -v 'pragma: allowlist path' | grep -E -q '(/home/[a-zA-Z0-9_.-]+|/Users/[a-zA-Z0-9_.-]+|C:\\Users\\[a-zA-Z0-9_.-]+)'; then
            echo "PATH PRIVACY BLOCK: Absolute local machine path detected in git diff. Use relative paths or bypass with 'pragma: allowlist path'." >&2
            exit 2
          fi
        fi
      fi
    fi
  fi

  # Reminders for conventional skills
  if echo "$input" | grep -E -q "(git commit|git-commit)"; then
    advise "Reminder: Use ami-ship-change (commit-only mode) for proper commit formatting."
  fi
  if echo "$input" | grep -E -q "(git push|git-push)"; then
    advise "Reminder: Run ami-ship-change (with ami-change-validator) before pushing code."
  fi
  if echo "$input" | grep -E -q "gh pr create"; then
    advise "Reminder: Run ami-ship-change (pr mode) or ami-detect-pr-conflicts before creating a PR."
  fi
elif [ "$event" = "PostToolUse" ]; then
  # Fast in-memory extraction (Zero-Spawn). new_string also matches MultiEdit edits[]; new_source covers NotebookEdit.
  added=$(echo "$input" | sed -n 's/.*"\(Replacement\|new_str\|new_string\|Content\|content\|patch\|new_source\)":[[:space:]]*"\([^"]*\)".*/\2/p' | head -n 1)

  file=$(echo "$input" | sed -n 's/.*"\(file_path\|notebook_path\|Path\|TargetFile\|AbsolutePath\|target_file\|path\)":[[:space:]]*"\([^"]*\)".*/\2/p' | head -n 1)

  if [ -z "$added" ] && [ -n "$file" ] && [ -f "$file" ]; then
    if git ls-files --error-unmatch "$file" >/dev/null 2>&1; then
      added=$(GIT_OPTIONAL_LOCKS=0 git diff -U0 "$file" 2>/dev/null | grep -E '^\+[^\\+]' || echo "")
    else
      added=$(cat "$file" 2>/dev/null || echo "")
    fi
  fi

  if [ -n "$added" ]; then
    if echo "$added" | grep -E -q "console\.log|debugger|TODO|FIXME"; then
      if [ -n "$file" ]; then
        advise "Warning: Detected debug statements or TODOs in modified lines of $file. Review before commit."
      else
        advise "Warning: Detected debug statements or TODOs in recent tool modifications. Review before commit."
      fi
    fi
  fi
fi

# No decision field in Claude mode: a PreToolUse decision would override Claude Code's own permission prompt.
if [ "$claude_mode" = "1" ] && [ -n "$advisories" ]; then
  printf '{"hookSpecificOutput":{"hookEventName":"%s","additionalContext":"%s"}}\n' "$(json_escape "$event")" "$(json_escape "$advisories")"
fi

exit 0
