#!/usr/bin/env bash
# Production's own address (needs PROJECT and REGION, run by setup-domain.sh and the Deploy workflow).
#
#     deploy/domain.sh map SERVICE DOMAIN     connects DOMAIN to SERVICE, if it is not already
#     deploy/domain.sh only-custom SERVICE    turns off the run.app address of SERVICE
#
# Google needs the run.app address when it connects a domain: turn it off last.
set -euo pipefail

mappings() { gcloud beta run domain-mappings "$@" --quiet --project "$PROJECT" --region "$REGION"; }

# Lists instead of describing, so that a refused permission is not mistaken for "no mapping".
exists() {
  local names
  names="$(mappings list --format 'value(metadata.name)')" || exit 1
  grep -qxF "$1" <<< "$names"
}

case "${1:-}" in
  map)
    if exists "$3"; then echo "$3 is already connected."; exit 0; fi
    mappings create --service "$2" --domain "$3"
    ;;
  only-custom)
    gcloud run services update "$2" --quiet --project "$PROJECT" --region "$REGION" --no-default-url
    ;;
  *)
    echo "Usage: deploy/domain.sh map|only-custom ..." >&2
    exit 1
    ;;
esac
