#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-uwaterlooveo3}"
ZONE_NAME="${ZONE_NAME:-}"
ROOT_DOMAIN="${ROOT_DOMAIN:-clawdvideo.com}"
TTL="${TTL:-300}"

if [[ -z "${ZONE_NAME}" ]]; then
  cat <<'USAGE'
Usage:
  ZONE_NAME=<cloud-dns-zone> ./scripts/configure-clerk-production-dns.sh

Optional env vars:
  PROJECT_ID=uwaterlooveo3
  ROOT_DOMAIN=clawdvideo.com
  TTL=300
USAGE
  exit 1
fi

ROOT_DOMAIN="${ROOT_DOMAIN%.}"

declare -a RECORDS=(
  "clerk.${ROOT_DOMAIN}.|frontend-api.clerk.services."
  "accounts.${ROOT_DOMAIN}.|accounts.clerk.services."
  "clkmail.${ROOT_DOMAIN}.|mail.wbkm24lkfe6f.clerk.services."
  "clk._domainkey.${ROOT_DOMAIN}.|dkim1.wbkm24lkfe6f.clerk.services."
  "clk2._domainkey.${ROOT_DOMAIN}.|dkim2.wbkm24lkfe6f.clerk.services."
)

echo "Project: ${PROJECT_ID}"
echo "Zone: ${ZONE_NAME}"
echo "Domain: ${ROOT_DOMAIN}"
echo

TMP_TXN="/tmp/clerk-dns-${RANDOM}.yaml"
gcloud dns record-sets transaction start \
  --project="${PROJECT_ID}" \
  --zone="${ZONE_NAME}" \
  --transaction-file="${TMP_TXN}" >/dev/null

for ENTRY in "${RECORDS[@]}"; do
  NAME="${ENTRY%%|*}"
  TARGET="${ENTRY##*|}"

  EXISTING="$(gcloud dns record-sets list \
    --project="${PROJECT_ID}" \
    --zone="${ZONE_NAME}" \
    --name="${NAME}" \
    --type="CNAME" \
    --format='value(rrdatas[0])')"
  EXISTING_TTL="$(gcloud dns record-sets list \
    --project="${PROJECT_ID}" \
    --zone="${ZONE_NAME}" \
    --name="${NAME}" \
    --type="CNAME" \
    --format='value(ttl)')"
  REMOVE_TTL="${EXISTING_TTL:-${TTL}}"

  if [[ -n "${EXISTING}" && "${EXISTING}" != "${TARGET}" ]]; then
    gcloud dns record-sets transaction remove \
      --project="${PROJECT_ID}" \
      --zone="${ZONE_NAME}" \
      --name="${NAME}" \
      --type="CNAME" \
      --ttl="${REMOVE_TTL}" \
      "${EXISTING}" \
      --transaction-file="${TMP_TXN}" >/dev/null
  fi

  if [[ "${EXISTING}" != "${TARGET}" ]]; then
    gcloud dns record-sets transaction add \
      --project="${PROJECT_ID}" \
      --zone="${ZONE_NAME}" \
      --name="${NAME}" \
      --type="CNAME" \
      --ttl="${TTL}" \
      "${TARGET}" \
      --transaction-file="${TMP_TXN}" >/dev/null
    echo "UPSERT ${NAME} -> ${TARGET}"
  else
    echo "OK     ${NAME} -> ${TARGET}"
  fi
done

gcloud dns record-sets transaction execute \
  --project="${PROJECT_ID}" \
  --zone="${ZONE_NAME}" \
  --transaction-file="${TMP_TXN}" >/dev/null

echo
echo "Done. Verify from Clerk dashboard."
