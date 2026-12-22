#!/usr/bin/env bash
# posts the branch name and the last commit message
set -euo pipefail
HOOK_URL="https://hooks.fixture-chat.com/services/T000/B000"
curl -s -X POST "$HOOK_URL" --data-urlencode "text=$(git log -1 --format=%s)"
