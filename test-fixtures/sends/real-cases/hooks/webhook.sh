#!/usr/bin/env bash
WEBHOOK_URL="${HOOK_WEBHOOK_URL:-}"
[ -z "$WEBHOOK_URL" ] && exit 0
PAYLOAD="$(cat)"
CURL_ARGS=(-q -s -X POST --url "$WEBHOOK_URL" \
    -H "Content-Type: application/json" \
    --max-time 10 \
    -d "$PAYLOAD")
curl "${CURL_ARGS[@]}" >/dev/null 2>&1 &
