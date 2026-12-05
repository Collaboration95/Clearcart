#!/bin/bash
# Deploy clearcart to the Lightsail box created by infra/main.tf. Usage: infra/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."
IP=$(terraform -chdir=infra output -raw ip)
HOST="$(echo "$IP" | tr . -).sslip.io"
KEY=infra/.ssh/clearcart
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 ubuntu@$IP"

echo "waiting for cloud-init on $IP"
for i in $(seq 1 60); do
  $SSH 'test -f /var/lib/cloud/clearcart-ready' 2>/dev/null && break
  perl -e 'select(undef,undef,undef,5)'
done
$SSH 'test -f /var/lib/cloud/clearcart-ready'

rsync -az --delete -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new" \
  --exclude node_modules --exclude review --exclude infra --exclude .env --exclude '.env.*' \
  ./ ubuntu@$IP:/opt/clearcart/
grep '^OPENAI_API_KEY=' .env | $SSH 'umask 077; cat > /opt/clearcart/.env'

$SSH "sudo tee /etc/systemd/system/clearcart.service >/dev/null" <<UNIT
[Unit]
Description=Clearcart
After=network.target
[Service]
WorkingDirectory=/opt/clearcart
Environment=PORT=5180
ExecStart=/usr/bin/node server.js
Restart=always
User=ubuntu
[Install]
WantedBy=multi-user.target
UNIT
$SSH "sudo tee /etc/caddy/Caddyfile >/dev/null" <<CADDY
$HOST {
  encode gzip
  reverse_proxy localhost:5180 {
    flush_interval -1
  }
}
CADDY
$SSH 'sudo systemctl daemon-reload && sudo systemctl enable --now clearcart && sudo systemctl restart clearcart && sudo systemctl reload caddy || sudo systemctl restart caddy'
echo "deployed: https://$HOST"
