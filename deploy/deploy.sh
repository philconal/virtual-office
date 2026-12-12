#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
new=${1:?usage: deploy.sh <sha>}
old=$(cat .tag 2>/dev/null || true)
dc() { docker compose -f docker-compose.prod.yml "$@"; }
up() { TAG=$1 dc up -d --pull missing --remove-orphans; }
healthy() {
  for _ in $(seq 24); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$(TAG=$new dc ps -q backend)" 2>/dev/null)" = healthy ] && return
    sleep 5
  done
  return 1
}
if up "$new" && healthy; then
  echo "$new" > .tag
  echo "deployed $new"
else
  echo "deploy of $new failed, rolling back to ${old:-nothing}" >&2
  [ -n "$old" ] && up "$old"
  exit 1
fi
