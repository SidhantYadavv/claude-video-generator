#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

INSTANCE="${CLOUDSQL_INSTANCE_CONNECTION_NAME:-}"
if [[ -z "$INSTANCE" ]]; then
  echo "Missing CLOUDSQL_INSTANCE_CONNECTION_NAME in environment/.env"
  exit 1
fi

DB_PORT="${DB_PROXY_PORT:-5432}"

if lsof -nP -iTCP:"$DB_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $DB_PORT already in use. Assuming DB proxy is already running."
  npm run dev:server
  exit $?
fi

if command -v cloud-sql-proxy >/dev/null 2>&1; then
  PROXY_CMD=(cloud-sql-proxy --gcloud-auth --address 127.0.0.1 --port "$DB_PORT" "$INSTANCE")
elif [[ -x "$ROOT_DIR/cloud_sql_proxy" ]]; then
  PROXY_CMD=("$ROOT_DIR/cloud_sql_proxy" --port "$DB_PORT" "$INSTANCE")
else
  echo "Cloud SQL proxy not found. Install cloud-sql-proxy or provide ./cloud_sql_proxy"
  exit 1
fi

"${PROXY_CMD[@]}" &
PROXY_PID=$!

cleanup() {
  if kill -0 "$PROXY_PID" >/dev/null 2>&1; then
    kill "$PROXY_PID" >/dev/null 2>&1 || true
    wait "$PROXY_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

for _ in {1..40}; do
  if lsof -nP -iTCP:"$DB_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

if ! lsof -nP -iTCP:"$DB_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "DB proxy failed to start on port $DB_PORT"
  exit 1
fi

echo "DB proxy running on 127.0.0.1:$DB_PORT"
npm run dev:server
