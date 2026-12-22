#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/sichuan-mahjong
mkdir -p "$APP_DIR/data"

# 1. Install Node.js 24 LTS & Nginx if missing
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y nginx

# 2. Install ws dependency cleanly inside app directory (China mirror for fast Shanghai install)
cd "$APP_DIR"
if [ ! -d node_modules/ws ]; then
  npm install --no-save --registry=https://registry.npmmirror.com ws || npm install --no-save ws
fi

# 3. Import D1 snapshot once if provided
if [ -f "$APP_DIR/data/d1-export.json" ]; then
  node "$APP_DIR/server/import-d1.mjs" "$APP_DIR/data/d1-export.json"
  rm -f "$APP_DIR/data/d1-export.json"
fi
chmod 700 "$APP_DIR/data"
[ -f "$APP_DIR/data/mahjong.sqlite" ] && chmod 600 "$APP_DIR/data/mahjong.sqlite"

# 4. Systemd auto-restart service
cat >/etc/systemd/system/sichuan-mahjong.service <<EOF
[Unit]
Description=Sichuan Mahjong (Node.js + SQLite + WebSocket)
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=8787
Environment=HOST=127.0.0.1
Environment=DB_PATH=$APP_DIR/data/mahjong.sqlite
ExecStart=/usr/bin/node $APP_DIR/server/index.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable sichuan-mahjong
systemctl restart sichuan-mahjong

# 5. Hardened Nginx proxy on port 80 (anti-CC rate limit + 0-byte bot drop + 15GB monthly breaker)
cat >/etc/nginx/conf.d/scmj-limits.conf <<'EOF'
limit_req_zone $binary_remote_addr zone=scmj_auth:10m rate=15r/m;
limit_req_zone $binary_remote_addr zone=scmj_api:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=scmj_site:10m rate=20r/s;
limit_conn_zone $binary_remote_addr zone=scmj_conn:10m;
limit_req_status 429;
limit_conn_status 429;
EOF

cat >/etc/nginx/sites-available/sichuan-mahjong <<'EOF'
server {
    listen 80 default_server;
    server_name _;
    server_tokens off;
    client_max_body_size 1m;
    client_body_timeout 10s;
    client_header_timeout 10s;
    keepalive_timeout 20s;
    send_timeout 15s;

    # Hard monthly outbound-traffic safety breaker (created automatically at 15 GB decimal, leaving 5 GB buffer under 20 GB free CDT quota)
    if (-f /etc/nginx/scmj_quota_lock) {
        return 444;
    }

    gzip on;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

    # Silently close common exploit/scanner probes (0 outbound bytes)
    location ~* (\.php|\.env|\.git|wp-admin|wp-login|phpmyadmin|xmlrpc|actuator) {
        return 444;
    }

    location ~ ^/api/auth/(login|register)$ {
        limit_conn scmj_conn 40;
        limit_req zone=scmj_auth burst=10 nodelay;
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 20s;
    }

    location /api/ {
        limit_conn scmj_conn 40;
        limit_req zone=scmj_api burst=30 nodelay;
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }

    location /ws/ {
        limit_conn scmj_conn 40;
        limit_req zone=scmj_api burst=15 nodelay;
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }

    location / {
        limit_conn scmj_conn 40;
        limit_req zone=scmj_site burst=40 nodelay;
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
EOF
ln -sf /etc/nginx/sites-available/sichuan-mahjong /etc/nginx/sites-enabled/sichuan-mahjong
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# 6. Free local 15 GB/month outbound traffic circuit breaker (keeps SSH/Cloud Assistant alive)
cat >/usr/local/bin/scmj-traffic-guard.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
LIMIT_BYTES=15000000000
STATE=/var/lib/scmj-traffic.state
LOCK=/etc/nginx/scmj_quota_lock
LOG=/var/log/scmj-traffic.log
IFACE=$(ip route get 223.5.5.5 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)
[ -z "$IFACE" ] && IFACE=eth0
CUR_TX=$(cat "/sys/class/net/${IFACE}/statistics/tx_bytes" 2>/dev/null || echo 0)
CUR_YM=$(date -u +%Y-%m)
LAST_YM="$CUR_YM"
LAST_TX="$CUR_TX"
TOTAL=0
if [ -f "$STATE" ]; then
  read -r LAST_YM LAST_TX TOTAL < "$STATE" || true
fi
if [ "$LAST_YM" != "$CUR_YM" ]; then
  TOTAL=0
  rm -f "$LOCK"
  echo "$(date -Is) month rollover $LAST_YM -> $CUR_YM: reset counter & unlock" >> "$LOG"
  LAST_YM="$CUR_YM"
elif [ "$CUR_TX" -ge "$LAST_TX" ]; then
  TOTAL=$((TOTAL + CUR_TX - LAST_TX))
else
  TOTAL=$((TOTAL + CUR_TX))
fi
echo "$CUR_YM $CUR_TX $TOTAL" > "$STATE"
if [ "$TOTAL" -ge "$LIMIT_BYTES" ]; then
  if [ ! -f "$LOCK" ]; then
    touch "$LOCK"
    echo "$(date -Is) BREAKER TRIPPED: total=${TOTAL} bytes >= ${LIMIT_BYTES} bytes on ${IFACE}" >> "$LOG"
  fi
fi
EOF
chmod 755 /usr/local/bin/scmj-traffic-guard.sh
/usr/local/bin/scmj-traffic-guard.sh
echo "*/2 * * * * root /usr/local/bin/scmj-traffic-guard.sh" >/etc/cron.d/scmj-traffic-guard
chmod 644 /etc/cron.d/scmj-traffic-guard

sleep 1
curl -fsS http://127.0.0.1:8787/api/health
echo ""
echo "Deployment complete!"
