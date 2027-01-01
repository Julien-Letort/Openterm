#!/usr/bin/env bash
# Checks a deployed service: homepage and demo public, API refused without an account, and Auth0 shows its sign-in page for this address.
#
#     deploy/check.sh SERVICE [DOMAIN]        (run by the deploy workflows)
#
# Checks https://DOMAIN if it answers, else the run.app address. The "custom" output says which.
# Needs PROJECT, REGION, AUTH0_DOMAIN and AUTH0_CLIENT_ID. The logs are public: never print a secret.
set -euo pipefail

SERVICE="$1"
DOMAIN="${2:-}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

# curl also checks the certificate. No answer there is normal until the DNS and the certificate are ready.
custom=false
if [ -n "$DOMAIN" ]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --retry 3 --max-time 60 "https://$DOMAIN/api/status" || true)"
  if [ "$code" = 401 ]; then custom=true; else echo "::warning::https://$DOMAIN is not ready (HTTP $code)"; fi
fi
if [ "$custom" = true ]; then
  url="https://$DOMAIN"
else
  url="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)')"
fi

while read -r path expected; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$url$path" || true)"
  if [ "$code" != "$expected" ]; then
    echo "::error::Expected $expected on $path without an account, got $code"
    exit 1
  fi
done <<'PATHS'
/ 200
/api/status 401
/index.html 401
PATHS
# The demo, with the files its page loads. Their names change with each version.
page="$(curl -sf --max-time 60 "$url/demo")" || { echo "::error::The demo is not public"; exit 1; }
files="$(grep -oE '"/assets/[A-Za-z0-9._-]+"' <<< "$page" | tr -d '"')" || { echo "::error::The demo loads no file"; exit 1; }
for path in $files; do
  curl -sf -o /dev/null --max-time 60 "$url$path" || { echo "::error::The demo needs $path, which is not public"; exit 1; }
done
# Auth0 answers with an error page if the client ID or the callback address is not in its settings.
answer="$(curl -sL -c "$TMP/cookies" -b "$TMP/cookies" -o /dev/null -w '%{http_code} %{url_effective}' \
  --max-time 60 "$url/auth/login" || true)"
if [[ "$answer" != "200 https://$AUTH0_DOMAIN/"* ]]; then
  echo "::error::Sign-in does not reach Auth0's page (HTTP ${answer%% *}). Check the application's settings in Auth0: $url/auth/callback must be an allowed callback URL."
  exit 1
fi
echo "tradingdata.fr is online: $url" | tee -a "$SUMMARY"
if [ -n "${GITHUB_OUTPUT:-}" ]; then printf 'url=%s\ncustom=%s\n' "$url" "$custom" >> "$GITHUB_OUTPUT"; fi
