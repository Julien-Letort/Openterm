#!/usr/bin/env bash
# One-time setup of the production address: connects DOMAIN and www.DOMAIN to OpenTerm.
#
#     bash deploy/setup-domain.sh PROJECT_ID DOMAIN
#
# Run it in Cloud Shell as an owner of the production project, after a first deployment, signed in with
# the account that verified DOMAIN in Search Console. It can be run again: it skips what exists.
# The deployment account gets no rights on the domain: only this script connects it.
set -euo pipefail

export PROJECT="${1:?Usage: bash deploy/setup-domain.sh PROJECT_ID DOMAIN}"
DOMAIN="${2:?Usage: bash deploy/setup-domain.sh PROJECT_ID DOMAIN}"
export REGION="europe-west1"
# "gcloud domains" has no use for a project, but refuses to run without one.
export CLOUDSDK_CORE_PROJECT="$PROJECT"
HERE="$(cd "$(dirname "$0")" && pwd)"

verified="$(gcloud domains list-user-verified --format='value(id)')"
if ! grep -qxF "$DOMAIN" <<< "$verified"; then
  echo "Google does not know yet that $DOMAIN is yours. Verify it, then run this script again:"
  gcloud domains verify "$DOMAIN"
  exit 1
fi

for name in "$DOMAIN" "www.$DOMAIN"; do
  bash "$HERE/domain.sh" map openterm "$name"
done

for name in "$DOMAIN" "www.$DOMAIN"; do
  printf '\nDNS records to add for %s:\n\n' "$name"
  gcloud beta run domain-mappings describe --domain "$name" --project "$PROJECT" --region "$REGION" \
    --flatten='status.resourceRecords[]' \
    --format='table(status.resourceRecords.type, status.resourceRecords.rrdata)'
done

cat <<DONE

At the domain's DNS host, replace the existing A, AAAA and CNAME records of these two names with the ones above.
Leave the MX and TXT records of $DOMAIN: they are for email and for the proof of ownership.
Once https://$DOMAIN answers, run the "Deploy" workflow again: it checks this address, then turns off run.app.
DONE
