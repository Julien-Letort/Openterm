#!/usr/bin/env bash
# Checks a deployed service: password required, interface served, data available.
#
#     deploy/check.sh SERVICE        (needs PROJECT and REGION, run by the deploy workflows)
#
# The logs are public: never print the password.
set -euo pipefail

SERVICE="$1"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

url="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)')"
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
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "url=$url" >> "$GITHUB_OUTPUT"; fi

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
