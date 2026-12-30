#!/usr/bin/env bash
# Shows the preview's address in a comment on its pull request.
# Run by preview.yml, with GH_TOKEN, GITHUB_REPOSITORY, NUMBER, STATE, COMMIT, URL and DATA.
set -euo pipefail

if [ "$STATE" = closed ]; then
  gh pr comment "$NUMBER" --edit-last --body "Preview removed." || echo "No comment to update."
else
  if [ "$DATA" = live ]; then data="live"; else data="simulated (add the \`live-data\` label for live data)"; fi
  gh pr comment "$NUMBER" --edit-last --create-if-none --body "**Preview:** $URL

Commit ${COMMIT:0:7} · data: $data · sign in with a previews account: production accounts do not work here, sign up once. Removed when this pull request closes."
fi

# The link used to be at the top of the description too: remove that line, recognised by its hidden marker.
pull="repos/$GITHUB_REPOSITORY/pulls/$NUMBER"
marker='<!-- preview -->'
gh api "$pull" --jq '.body // ""' | tr -d '\r' > "$RUNNER_TEMP/old"
if grep -qF "$marker" "$RUNNER_TEMP/old"; then
  { grep -vF "$marker" "$RUNNER_TEMP/old" || true; } | sed '/./,$!d' > "$RUNNER_TEMP/new"
  gh api -X PATCH "$pull" -F "body=@$RUNNER_TEMP/new" --silent
fi
