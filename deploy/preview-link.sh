#!/usr/bin/env bash
# Shows the preview's address on its pull request: in a comment, and at the top of the description.
# Run by preview.yml, with GH_TOKEN, GITHUB_REPOSITORY, NUMBER, STATE, COMMIT, URL, DATA and NOTE (optional).
set -euo pipefail

if [ "$STATE" = closed ]; then
  gh pr comment "$NUMBER" --edit-last --body "Preview removed." || echo "No comment to update."
else
  if [ "$DATA" = live ]; then data="live"; else data="simulated (add the \`live-data\` label for live data)"; fi
  gh pr comment "$NUMBER" --edit-last --create-if-none --body "**Preview:** $URL

Commit ${COMMIT:0:7} · data: $data · sign in with your tradingdata.fr account. Removed when this pull request closes.${NOTE:+

$NOTE}"
fi

# Keeps one line at the top of the description, recognised by its hidden marker. The rest is left as is.
pull="repos/$GITHUB_REPOSITORY/pulls/$NUMBER"
marker='<!-- preview -->'
gh api "$pull" --jq '.body // ""' | tr -d '\r' > "$RUNNER_TEMP/old"
{
  if [ "$STATE" = open ]; then printf '**[Open the preview](%s)** %s\n\n' "$URL" "$marker"; fi
  { grep -vF "$marker" "$RUNNER_TEMP/old" || true; } | sed '/./,$!d'
} > "$RUNNER_TEMP/new"
gh api -X PATCH "$pull" -F "body=@$RUNNER_TEMP/new" --silent
