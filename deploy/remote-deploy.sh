#!/usr/bin/env bash
# Installed as /opt/ds-balance/bin/deploy and bound to the CI deploy key as a forced command:
#   ssh root@host <commit-sha> < bundle.tgz
# Unpacks the bundle as a new release, backs up the database, switches `current`, restarts,
# health-checks, and rolls back to the previous release if the new one does not come up.
set -euo pipefail

APP=/opt/ds-balance
DATA=/var/lib/ds-balance
KEEP=5
HEALTH=http://127.0.0.1:3110/health

sha="${SSH_ORIGINAL_COMMAND:-${1:-}}"
[[ "$sha" =~ ^[0-9a-f]{7,40}$ ]] || { echo "usage: deploy <commit-sha> < bundle.tgz" >&2; exit 2; }

exec 9>"$APP/deploy.lock"
flock -n 9 || { echo "another deploy is running" >&2; exit 3; }

id="$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:7}"
release="$APP/releases/$id"
mkdir -p "$release"
# The bundle arrives on stdin; cap it at 300 MB.
head -c 314572800 | tar -xz -C "$release" --no-same-owner
[ -f "$release/apps/server/dist/index.js" ] || { echo "bundle has no server build" >&2; rm -rf "$release"; exit 4; }
chown -R root:root "$release"
chmod -R go-w,a+rX "$release"
echo "$sha" > "$release/REVISION"

previous="$(readlink -f "$APP/current" 2>/dev/null || true)"

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -m 2 "$HEALTH" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

systemctl stop ds-balance || true
# Consistent copy while stopped: schema changes only move forward, so keep a way back.
if [ -f "$DATA/balance.sqlite" ]; then
  backup="$DATA/backups/$id"
  mkdir -p "$backup"
  cp -a "$DATA"/balance.sqlite* "$backup"/
  ls -1dt "$DATA"/backups/*/ 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -rf
fi
ln -sfn "$release" "$APP/current.tmp" && mv -Tf "$APP/current.tmp" "$APP/current"
systemctl start ds-balance

if healthy; then
  echo "deployed $id"
else
  echo "new release failed its health check; recent log:" >&2
  journalctl -u ds-balance -n 40 --no-pager >&2 || true
  if [ -n "$previous" ] && [ -d "$previous" ]; then
    systemctl stop ds-balance || true
    if [ -n "${backup:-}" ]; then
      rm -f "$DATA"/balance.sqlite*
      cp -a "$backup"/balance.sqlite* "$DATA"/
    fi
    ln -sfn "$previous" "$APP/current.tmp" && mv -Tf "$APP/current.tmp" "$APP/current"
    systemctl start ds-balance
    healthy && echo "rolled back to $(basename "$previous")" >&2
  fi
  exit 1
fi

# Keep the newest releases (current is always among them).
ls -1dt "$APP"/releases/*/ | tail -n +$((KEEP + 1)) | while read -r old; do
  [ "$(readlink -f "$old")" = "$(readlink -f "$APP/current")" ] || rm -rf "$old"
done
