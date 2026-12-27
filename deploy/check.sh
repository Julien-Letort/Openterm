#!/usr/bin/env bash
# Checks a deployed service: access refused without signing in, then
#   - with accounts (AUTH0_DOMAIN and AUTH0_CLIENT_ID set): Auth0 shows its sign-in page for this address;
#   - with the shared password (previews): interface served, data available.
#
#     deploy/check.sh SERVICE [DOMAIN]        (needs PROJECT and REGION, run by the deploy workflows)
#
# Checks https://DOMAIN if it answers, else the run.app address. The "custom" output says which.
# The logs are public: never print the password.
set -euo pipefail

SERVICE="$1"
DOMAIN="${2:-}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

# curl also checks the certificate. No answer there is normal until the DNS and the certificate are ready.
custom=false
if [ -n "$DOMAIN" ]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --retry 3 --max-time 60 "https://$DOMAIN/" || true)"
  if [ "$code" = 401 ]; then custom=true; else echo "::warning::https://$DOMAIN is not ready (HTTP $code)"; fi
fi
if [ "$custom" = true ]; then
  url="https://$DOMAIN"
else
  url="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)')"
fi

if [ -n "${AUTH0_CLIENT_ID:-}" ]; then
  for path in / /api/status; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$url$path" || true)"
    if [ "$code" != 401 ]; then
      echo "::error::Expected 401 on $path without an account, got $code"
      exit 1
    fi
  done
  # Auth0 answers with an error page if the client ID or the callback address is not in its settings.
  answer="$(curl -sL -c "$TMP/cookies" -b "$TMP/cookies" -o /dev/null -w '%{http_code} %{url_effective}' \
    --max-time 60 "$url/auth/login" || true)"
  if [[ "$answer" != "200 https://$AUTH0_DOMAIN/"* ]]; then
    echo "::error::Sign-in does not reach Auth0's page (HTTP ${answer%% *}). Check the application's settings in Auth0: $url/auth/callback must be an allowed callback URL."
    exit 1
  fi
  echo "tradingdata.fr is online, with accounts: $url" | tee -a "$SUMMARY"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then printf 'url=%s\ncustom=%s\n' "$url" "$custom" >> "$GITHUB_OUTPUT"; fi
  exit 0
fi

password="$(gcloud secrets versions access latest --secret openterm-password --project "$PROJECT")"
echo "::add-mask::$password"
# The password goes through a file, not the command line.
printf 'user = "openterm:%s"\n' "$password" > "$TMP/curl.conf"

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$url/" || true)"
if [ "$code" != 401 ]; then
  echo "::error::Expected 401 without the password, got $code"
  exit 1
fi
curl -sf --max-time 60 -K "$TMP/curl.conf" -o "$TMP/page" "$url/"
grep -q '<title>tradingdata.fr</title>' "$TMP/page"
echo "tradingdata.fr is online: $url" | tee -a "$SUMMARY"
if [ -n "${GITHUB_OUTPUT:-}" ]; then printf 'url=%s\ncustom=%s\n' "$url" "$custom" >> "$GITHUB_OUTPUT"; fi

# Yahoo sometimes blocks hosting providers. That is worth knowing, but the deployment itself worked.
for path in "quotes?symbols=AAPL,MC.PA" "history?symbol=AAPL&period=1mo&interval=1d" "curve?region=US" \
  "options?symbol=AAPL" "options?symbol=%5EFCHI" "macro?region=US" "macro?region=EU" "macro?region=FR"; do
  code="$(curl -s -o "$TMP/body" -w '%{http_code}' --max-time 90 -K "$TMP/curl.conf" "$url/api/$path" || true)"
  if [ "$code" = 200 ]; then
    echo "OK $path (source: $(jq -r .source "$TMP/body"))" | tee -a "$SUMMARY"
    missing="$(jq -r '[.missing[]?.id] | join(", ")' "$TMP/body")"
    if [ -n "$missing" ]; then echo "::warning::Missing in $path: $missing"; fi
  else
    echo "::warning::Data failed for $path: HTTP $code $(head -c 300 "$TMP/body" 2>/dev/null | tr -d '\r\n')"
  fi
done
