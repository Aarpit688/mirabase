#!/usr/bin/env bash
# The quickstart as one script: write, read, edit with If-Match, versions, diff, revert, a branch merged into main,
# search, and (with an LLM configured) an answer that cites the reverted version. Needs curl and jq.
#
#   eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)" && examples/quickstart.sh
# (with the source stack: eval "$(scripts/dev/stack.sh env)").
set -euo pipefail
: "${MIRABASE_API_URL:?set MIRABASE_API_URL (examples/README.md, Before you start)}"
: "${MIRABASE_API_KEY:?set MIRABASE_API_KEY}"
# The key goes only to https, or to plain http on this machine. curl follows no redirect without -L.
THIS_MACHINE='^http://(localhost|127\.[0-9]+\.[0-9]+\.[0-9]+|\[::1])(:[0-9]+)?(/.*)?$'
if [[ $MIRABASE_API_URL != https://* && ! $MIRABASE_API_URL =~ $THIS_MACHINE ]]; then
  echo "MIRABASE_API_URL must be https, or plain http on this machine (localhost, 127.0.0.0/8 or [::1])" >&2
  exit 1
fi
AUTH=(-H "Authorization: Bearer $MIRABASE_API_KEY")
SPACE_ID=${SPACE_ID:-default}
FILES="$MIRABASE_API_URL/v2/spaces/$SPACE_ID/files"
BRANCHES="$MIRABASE_API_URL/v2/spaces/$SPACE_ID/branches"
P=/notes/launch.md

echo "1. write"
V1=$(curl -sf -X PUT "$FILES?path=$P" "${AUTH[@]}" -H "Content-Type: text/markdown" \
  --data-binary $'The launch is on March 14.\nTina owns the checklist.\n' | jq -r .version_id)
echo "   version $V1"

echo "2. read (ETag names the version)"
curl -sf -D - -o /dev/null "$FILES?path=$P" "${AUTH[@]}" | grep -i '^etag'

echo "3. edit with If-Match, then list versions"
curl -sf -X PATCH "$FILES?path=$P" "${AUTH[@]}" -H "If-Match: \"$V1\"" -H "Content-Type: application/json" \
  -d '{"edits": [{"old_text": "March 14", "new_text": "March 21"}]}' | jq -c '{version_id, previous_version_id}'
curl -sf "$FILES/versions?path=$P" "${AUTH[@]}" | jq -c '[.data[] | .id]'

echo "4. diff against version 1, then revert to it"
curl -sf "$FILES/diff?path=$P&from=$V1" "${AUTH[@]}" | jq -r .unified_diff
curl -sf -X POST "$FILES/revert?path=$P" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"version_id": "'"$V1"'"}' | jq -c '{latest_version_id}'

echo "5. an agent works on a branch, then it is merged"
BRANCH_ID=$(curl -sf -X POST "$BRANCHES" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"name": "agent/checklist-'"$RANDOM"'"}' | jq -r .id)
curl -sf -X PUT "$FILES?path=/notes/checklist.md&branch=$BRANCH_ID" "${AUTH[@]}" -H "Content-Type: text/markdown" \
  --data-binary $'- [ ] Freeze the API\n- [ ] Publish the SDK\n' | jq -c '{path, changed}'
curl -sf -X POST "$BRANCHES/$BRANCH_ID/checkpoints" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"name": "draft-1"}' | jq -c '{id, name}'
curl -sf "$BRANCHES/$BRANCH_ID/diff" "${AUTH[@]}" | jq -r '.data[] | "\(.change) \(.path)"'
curl -sf -X POST "$BRANCHES/$BRANCH_ID/merge" "${AUTH[@]}" -H "Idempotency-Key: merge-$BRANCH_ID" \
  -H "Content-Type: application/json" -d '{"message": "Add the launch checklist", "on_conflict": "abort"}' \
  | jq -c '{state, merged}'

echo "6. search"
curl -sf -X POST "$MIRABASE_API_URL/v2/retrieval/search" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"query": "who owns the checklist"}' | jq -c '[.data[:3][] | {path, version_id}]'

echo "7. answer (needs an LLM; 503 answer_not_configured without one)"
curl -s -X POST "$MIRABASE_API_URL/v2/retrieval/answer" "${AUTH[@]}" -H "Content-Type: application/json" \
  -d '{"question": "When is the launch, and who owns the checklist?"}' \
  | jq -c 'if .error then {error: .error.code} else {status, answer, citations: [.citations[] | {path, version_id}]} end'
