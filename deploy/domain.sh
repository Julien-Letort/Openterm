#!/usr/bin/env bash
# Custom addresses of the deployed services (needs PROJECT and REGION, run by the deploy workflows).
#
#     deploy/domain.sh map SERVICE DOMAIN     connects DOMAIN to SERVICE, if it is not already
#     deploy/domain.sh unmap DOMAIN           removes that connection, if there is one
#     deploy/domain.sh wait DOMAIN            waits up to 40 minutes for DOMAIN to answer over HTTPS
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
  unmap)
    if exists "$2"; then mappings delete --domain "$2"; fi
    ;;
  wait)
    # The API answers 401 without an account. curl also checks the certificate.
    for _ in $(seq 80); do
      code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$2/api/status" || true)"
      if [ "$code" = 401 ]; then echo "https://$2 is ready."; exit 0; fi
      sleep "${WAIT_SECONDS:-30}"
    done
    echo "https://$2 is not ready yet." >&2
    exit 1
    ;;
  only-custom)
    gcloud run services update "$2" --quiet --project "$PROJECT" --region "$REGION" --no-default-url
    ;;
  *)
    echo "Usage: deploy/domain.sh map|unmap|wait|only-custom ..." >&2
    exit 1
    ;;
esac
