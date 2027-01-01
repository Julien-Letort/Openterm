#!/usr/bin/env bash
# One-time Google Cloud setup, so that GitHub Actions can deploy OpenTerm without a stored key.
#
#     bash deploy/setup-gcp.sh PROJECT_ID            production (deploy.yml)
#     bash deploy/setup-gcp.sh PROJECT_ID preview    pull request previews (preview.yml)
#
# Use two different projects, so that code from a pull request can never touch production.
# Run it in Cloud Shell as an owner of the project. It can be run again: it skips what exists.
set -euo pipefail

PROJECT="${1:?Usage: bash deploy/setup-gcp.sh PROJECT_ID [preview]}"
case "${2:-}" in
  "") WORKFLOW="deploy.yml" ;;
  preview) WORKFLOW="preview.yml" ;;
  *) echo "Unknown option: $2 (only \"preview\" is accepted)" >&2; exit 1 ;;
esac
REGION="europe-west1"
# GitHub's permanent ID for Julien-Letort/Openterm: unlike the name, nobody else can reuse it.
REPO="Julien-Letort/Openterm"
REPO_ID="1491936604"

APP="openterm@${PROJECT}.iam.gserviceaccount.com"
WORKFLOW_PATH=".github/workflows/$WORKFLOW"
DEPLOYER="openterm-deploy@${PROJECT}.iam.gserviceaccount.com"

gc() { gcloud --project "$PROJECT" --quiet "$@"; }
step() { printf '\n==> %s\n' "$*"; }

# In a new project, services, permissions and accounts can take a minute or two to take effect.
retry() {
  local attempt
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
    if "$@" >/dev/null; then return 0; fi
    echo "    attempt $attempt failed, retrying in 10 s"
    sleep 10
  done
  "$@" >/dev/null
}

# Stop before changing anything if this project already trusts the other workflow.
trusted="$(gc iam workload-identity-pools providers describe openterm --location global \
  --workload-identity-pool github --format='value(attributeCondition)' 2>/dev/null || true)"
if [ -n "$trusted" ] && [[ "$trusted" != *"/$WORKFLOW@"* ]]; then
  echo "$PROJECT is already set up for another workflow. Use a separate project for $WORKFLOW." >&2
  exit 1
fi

step "Enabling the services"
gc services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com firestore.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com
NUMBER="$(gc projects describe "$PROJECT" --format='value(projectNumber)')"

# Previews have their own Auth0 tenant: code from a pull request can read this secret.
SECRET="auth0-client-secret"
if [ "$WORKFLOW" = deploy.yml ]; then AUTH0_APP="production"; else AUTH0_APP="previews"; fi
step "Secret: $SECRET"
gc secrets describe "$SECRET" >/dev/null 2>&1 ||
  retry gc secrets create "$SECRET" --replication-policy=automatic
if [ -z "$(gc secrets versions list "$SECRET" --filter=state=ENABLED --format='value(name)')" ]; then
  read -rsp "Client Secret of the Auth0 application for $AUTH0_APP (nothing is shown as you paste it): " value
  echo
  if [ -z "$value" ]; then echo "Empty: run the script again with the secret." >&2; exit 1; fi
  printf %s "$value" | gc secrets versions add "$SECRET" --data-file=-
fi

# Optional. This secret can change or delete any account of its Auth0 tenant: previews must have another one than production.
MANAGEMENT="auth0-management-secret"
management=false
step "Optional secret: $MANAGEMENT, so that people can change or delete their account"
if [ -n "$(gc secrets versions list "$MANAGEMENT" --filter=state=ENABLED --format='value(name)' 2>/dev/null || true)" ]; then
  management=true
else
  read -rsp "Client Secret of the Auth0 machine-to-machine application for $AUTH0_APP (press Enter to skip): " value
  echo
  if [ -n "$value" ]; then
    gc secrets describe "$MANAGEMENT" >/dev/null 2>&1 ||
      retry gc secrets create "$MANAGEMENT" --replication-policy=automatic
    printf %s "$value" | gc secrets versions add "$MANAGEMENT" --data-file=-
    management=true
  fi
fi

# Optional, and never for previews: code from a pull request could write to anyone in the name of the site.
RESEND="resend-api-key"
resend=false
if [ "$WORKFLOW" = deploy.yml ]; then
  step "Optional secret: $RESEND, so that the app can send email"
  if [ -n "$(gc secrets versions list "$RESEND" --filter=state=ENABLED --format='value(name)' 2>/dev/null || true)" ]; then
    resend=true
  else
    read -rsp "Resend API key, with sending access only (press Enter to skip): " value
    echo
    if [ -n "$value" ]; then
      gc secrets describe "$RESEND" >/dev/null 2>&1 ||
        retry gc secrets create "$RESEND" --replication-policy=automatic
      printf %s "$value" | gc secrets versions add "$RESEND" --data-file=-
      resend=true
    fi
  fi
fi

step "Image repository (keeps the 5 latest images)"
gc artifacts repositories describe openterm --location "$REGION" >/dev/null 2>&1 ||
  retry gc artifacts repositories create openterm --location "$REGION" --repository-format docker
POLICY="$(mktemp)"
trap 'rm -f "$POLICY"' EXIT
cat > "$POLICY" <<'JSON'
[
  {"name": "delete-old", "action": {"type": "Delete"}, "condition": {"tagState": "any"}},
  {"name": "keep-latest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 5}}
]
JSON
gc artifacts repositories set-cleanup-policies openterm --location "$REGION" --policy "$POLICY" --no-dry-run >/dev/null

# Never replaced nor deleted by this script. The location cannot be changed later.
step "Database: Firestore, for each person's preferences"
gc firestore databases describe --database="(default)" >/dev/null 2>&1 ||
  retry gc firestore databases create --database="(default)" --location "$REGION" --type=firestore-native \
    --delete-protection
# Traces of deleted accounts erase themselves once the sessions they block have expired (backend/account.py).
retry gc firestore fields ttls update expires --collection-group=deleted --enable-ttl --async

step "Service accounts: one runs the app, the other deploys it"
for name in openterm openterm-deploy; do
  gc iam service-accounts describe "${name}@${PROJECT}.iam.gserviceaccount.com" >/dev/null 2>&1 ||
    retry gc iam service-accounts create "$name"
done

step "Permissions"
retry gc secrets add-iam-policy-binding "$SECRET" \
  --role roles/secretmanager.secretAccessor --member "serviceAccount:$APP"
if [ "$management" = true ]; then
  retry gc secrets add-iam-policy-binding "$MANAGEMENT" \
    --role roles/secretmanager.secretAccessor --member "serviceAccount:$APP"
fi
if [ "$resend" = true ]; then
  retry gc secrets add-iam-policy-binding "$RESEND" \
    --role roles/secretmanager.secretAccessor --member "serviceAccount:$APP"
fi
retry gc projects add-iam-policy-binding "$PROJECT" \
  --role roles/datastore.user --member "serviceAccount:$APP" --condition=None
retry gc artifacts repositories add-iam-policy-binding openterm --location "$REGION" \
  --role roles/artifactregistry.writer --member "serviceAccount:$DEPLOYER"
retry gc projects add-iam-policy-binding "$PROJECT" \
  --role roles/run.admin --member "serviceAccount:$DEPLOYER" --condition=None
retry gc iam service-accounts add-iam-policy-binding "$APP" \
  --role roles/iam.serviceAccountUser --member "serviceAccount:$DEPLOYER"

step "Trusting $WORKFLOW in $REPO"
gc iam workload-identity-pools describe github --location global >/dev/null 2>&1 ||
  retry gc iam workload-identity-pools create github --location global --display-name GitHub
gc iam workload-identity-pools providers describe openterm \
  --location global --workload-identity-pool github >/dev/null 2>&1 ||
  retry gc iam workload-identity-pools providers create-oidc openterm \
    --location global --workload-identity-pool github \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
    --attribute-condition "assertion.repository_id == '$REPO_ID' && assertion.workflow_ref.startsWith('$REPO/$WORKFLOW_PATH@')"
retry gc iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/${NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository_id/${REPO_ID}"

cat <<DONE

Done. In $WORKFLOW_PATH, set PROJECT to $PROJECT and PROJECT_NUMBER to (not a secret):

    $NUMBER
DONE
if [ "$management" = true ]; then
  echo
  echo "To turn on account management, set AUTH0_MANAGEMENT_CLIENT_ID in the same file."
fi
if [ "$resend" = true ]; then
  echo
  echo "To let the app send email, set EMAIL_FROM in the same file."
fi
