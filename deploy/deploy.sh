#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
services="backend worker web kit"
usage="usage: deploy.sh <${services// /|}|edge|all> <tag>"
svc=${1:?$usage} new=${2:?$usage}
dc() { docker compose -f docker-compose.prod.yml --env-file .env --env-file tags.env "$@"; }
var() { echo "${1}_TAG" | tr '[:lower:]' '[:upper:]'; }
healthy() {
  for _ in $(seq 24); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q "$1")" 2>/dev/null)" = healthy ] && return
    sleep 5
  done
  return 1
}

if [ "$svc" = all ]; then
  # lần cài đầu và khôi phục: mọi service cùng một tag
  [ -f tags.env ] && cp tags.env tags.env.old
  for s in $services; do echo "$(var "$s")=$new"; done > tags.env
  ok() { dc up -d --pull missing --remove-orphans && for s in $services edge; do healthy "$s" || return 1; done; }
  if ok; then
    rm -f tags.env.old
    echo "deployed all at $new"
  else
    echo "deploy of all at $new failed, rolling back" >&2
    [ -f tags.env.old ] && mv tags.env.old tags.env && dc up -d --remove-orphans
    exit 1
  fi
  exit
fi

if [ "$svc" = edge ]; then
  # edge chạy caddy:2, không có tag riêng: áp Caddyfile đang checkout; kiểm trước vì container này giữ TLS cho cả hệ thống
  dc run --rm --no-deps edge caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  if dc up -d --pull missing --no-deps --force-recreate edge && healthy edge; then echo "deployed edge at $new"; exit; fi
  echo "deploy of edge at $new failed" >&2
  exit 1
fi

case " $services " in *" $svc "*) ;; *) echo "$usage" >&2; exit 2 ;; esac
[ -f tags.env ] || { echo "tags.env missing: run deploy.sh all <sha> first" >&2; exit 1; }
v=$(var "$svc")
old=$(sed -n "s/^$v=//p" tags.env)
# chỉ sửa đúng một dòng: deploy của service khác chạy trước/sau không bị ghi đè tag
set_tag() { sed -i.bak "s/^$v=.*/$v=$1/" tags.env && rm tags.env.bak; }
set_tag "$new"
if dc up -d --pull missing --no-deps "$svc" && healthy "$svc"; then
  echo "deployed $svc $new"
else
  echo "deploy of $svc $new failed, rolling back to ${old:-nothing}" >&2
  set_tag "$old"
  [ -n "$old" ] && dc up -d --no-deps "$svc"
  exit 1
fi
