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

# 5. Temporary HTTP Nginx proxy on port 80 (works by IP now; Certbot upgrades to HTTPS after ICP filing)
cat >/etc/nginx/sites-available/sichuan-mahjong <<'EOF'
server {
    listen 80 default_server;
    server_name _;
    client_max_body_size 1m;
    gzip on;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}
EOF
ln -sf /etc/nginx/sites-available/sichuan-mahjong /etc/nginx/sites-enabled/sichuan-mahjong
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

sleep 1
curl -fsS http://127.0.0.1:8787/api/health
echo ""
echo "Deployment complete!"
