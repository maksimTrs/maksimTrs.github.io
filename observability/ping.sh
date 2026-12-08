#!/usr/bin/env bash
# Sends one test span to Langfuse and LangSmith over OTLP/HTTP JSON - the same wire format the
# Worker uses in prod - and prints each backend's HTTP status. Proves the keys and the format
# before anything depends on them. Keys come from the git-ignored file at the repo root
# (template: .env.example) and reach curl through stdin, never argv (visible to other processes).
# Usage (Git Bash, repo root): bash observability/ping.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
set -a
# shellcheck disable=SC1091 # CR stripped: Notepad saves CRLF, and "key\r" fails auth
. <(tr -d '\r' < "$root/.env")
set +a
: "${LANGFUSE_BASE_URL:?}" "${LANGFUSE_PUBLIC_KEY:?}" "${LANGFUSE_SECRET_KEY:?}"
: "${LANGSMITH_ENDPOINT:?}" "${LANGSMITH_API_KEY:?}"

hex() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }
end=$(date +%s%N)
body=$(cat <<JSON
{"resourceSpans":[{"resource":{"attributes":[
  {"key":"service.name","value":{"stringValue":"ai-factory-ping"}}]},
 "scopeSpans":[{"scope":{"name":"ping"},"spans":[{
  "traceId":"$(hex 16)","spanId":"$(hex 8)","name":"ping","kind":1,
  "startTimeUnixNano":"$((end - 1000000))","endTimeUnixNano":"$end",
  "attributes":[{"key":"langfuse.environment","value":{"stringValue":"local"}}]}]}]}]}
JSON
)

reply=$(mktemp)
trap 'rm -f "$reply"' EXIT
send() { # $1 = name, $2 = URL, stdin = curl config with the credentials
  local code
  code=$(curl --silent --show-error --output "$reply" --write-out '%{http_code}' \
    --config - --header 'Content-Type: application/json' --data "$body" "$2") || true
  echo "$1: HTTP $code $(head -c 300 "$reply")"
  [[ $code == 2* ]]
}

status=0
printf 'user = "%s:%s"\nheader = "x-langfuse-ingestion-version: 4"\n' \
  "$LANGFUSE_PUBLIC_KEY" "$LANGFUSE_SECRET_KEY" |
  send Langfuse "$LANGFUSE_BASE_URL/api/public/otel/v1/traces" || status=1
printf 'header = "x-api-key: %s"\nheader = "Langsmith-Project: ai-factory-local"\n' \
  "$LANGSMITH_API_KEY" |
  send LangSmith "$LANGSMITH_ENDPOINT/v1/traces" || status=1
exit $status
