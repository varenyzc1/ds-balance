#!/usr/bin/env bash
# One-time (idempotent) server preparation, run as root from a copy of this deploy/ directory:
#   bash server-setup.sh <public-url> [ci-deploy-public-key-file]
# Creates the service user and directories, installs a private Node 22, the systemd unit, the deploy
# command, the nginx entry and (optionally) the restricted CI deploy key. Starts nothing.
set -euo pipefail
cd "$(dirname "$0")"

PUBLIC_URL="${1:?usage: server-setup.sh <public-url> [deploy-key.pub]}"
DEPLOY_PUB="${2:-}"
NODE_VERSION=v22.18.0
NODE_MIRROR=https://registry.npmmirror.com/-/binary/node
APP=/opt/ds-balance
DATA=/var/lib/ds-balance
ETC=/etc/ds-balance
NGINX=/www/server/nginx/sbin/nginx
VHOST=/www/server/panel/vhost/nginx/ds-balance.conf

id ds-balance >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --no-create-home --shell /sbin/nologin ds-balance
install -d -m 755 "$APP" "$APP/bin" "$APP/releases"
install -d -m 700 -o ds-balance -g ds-balance "$DATA"
install -d -m 700 "$ETC"

# Private Node runtime, independent of the system / BaoTa Node versions.
if [ "$("$APP/node/bin/node" -v 2>/dev/null)" != "$NODE_VERSION" ]; then
  tmp="$(mktemp -d)"
  file="node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL "$NODE_MIRROR/$NODE_VERSION/$file" -o "$tmp/$file"
  curl -fsSL "$NODE_MIRROR/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$tmp/$file" -C "$tmp"
  rm -rf "$APP/node" && mv "$tmp/node-$NODE_VERSION-linux-x64" "$APP/node"
  chown -R root:root "$APP/node"
  rm -rf "$tmp"
fi
"$APP/node/bin/node" -v

if [ ! -f "$ETC/server.env" ]; then
  umask 077
  cat > "$ETC/server.env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3110
DATA_DIR=$DATA
PUBLIC_ORIGIN=$PUBLIC_URL
COOKIE_SECURE=false
TRUST_PROXY=loopback
BROWSER_LOGIN=false
EOF
fi

install -m 755 remote-deploy.sh "$APP/bin/deploy"
install -m 644 ds-balance.service /etc/systemd/system/ds-balance.service
systemctl daemon-reload
systemctl enable ds-balance >/dev/null

install -m 644 nginx.conf "$VHOST"
"$NGINX" -t
"$NGINX" -s reload

if systemctl is-active --quiet firewalld && ! firewall-cmd --query-port=8080/tcp >/dev/null; then
  firewall-cmd --permanent --add-port=8080/tcp >/dev/null && firewall-cmd --reload >/dev/null
fi

# CI key may only run the deploy command: no shell, no forwarding.
if [ -n "$DEPLOY_PUB" ]; then
  key="$(cat "$DEPLOY_PUB")"
  line="command=\"$APP/bin/deploy\",restrict $key"
  grep -qxF "$line" /root/.ssh/authorized_keys || echo "$line" >> /root/.ssh/authorized_keys
fi
echo "server ready"
