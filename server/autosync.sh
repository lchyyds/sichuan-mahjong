#!/usr/bin/env bash
# Zero-cost GitHub auto-sync for Sichuan Mahjong ECS (runs every 30 min via cron).
# - Only touches public/, src/, migrations/, server/. Never touches data/ or /etc/nginx/.
# - Checks syntax before copying; restarts sichuan-mahjong ONLY when backend files change.
set -euo pipefail

REPO_URL="https://github.com/lchyyds/sichuan-mahjong.git"
REPO_DIR="/opt/sichuan-mahjong-repo"
APP_DIR="/opt/sichuan-mahjong"
STATE_FILE="/var/lib/scmj-autosync.sha"
LOG_FILE="/var/log/scmj-autosync.log"
LOCK_FILE="/run/scmj-autosync.lock"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

log() {
  echo "$(date -Is) $*" >> "$LOG_FILE"
}

# Respect existing monthly traffic lock if tripped
if [ -f /etc/nginx/scmj_quota_lock ]; then
  exit 0
fi

# Cheap remote HEAD check first (a few hundred bytes; skips fetch when unchanged)
REMOTE_SHA="$(git ls-remote "$REPO_URL" refs/heads/main 2>/dev/null | awk '{print $1}' || true)"
if [ -z "$REMOTE_SHA" ]; then
  log "warn: ls-remote failed, skipping this cycle"
  exit 0
fi

LOCAL_SHA=""
[ -f "$STATE_FILE" ] && LOCAL_SHA="$(cat "$STATE_FILE" 2>/dev/null || true)"

if [ "$REMOTE_SHA" = "$LOCAL_SHA" ] && [ -d "$REPO_DIR/.git" ]; then
  exit 0
fi

if [ ! -d "$REPO_DIR/.git" ]; then
  rm -rf "$REPO_DIR"
  if ! git clone --depth 1 --branch main "$REPO_URL" "$REPO_DIR" >/dev/null 2>&1; then
    log "error: initial git clone failed"
    exit 1
  fi
else
  OLD_SHA="$(git -C "$REPO_DIR" rev-parse HEAD 2>/dev/null || true)"
  if ! git -C "$REPO_DIR" fetch --depth 1 origin main >/dev/null 2>&1; then
    log "warn: git fetch failed, skipping"
    exit 0
  fi
  git -C "$REPO_DIR" reset --hard FETCH_HEAD >/dev/null 2>&1
  [ -z "$LOCAL_SHA" ] && LOCAL_SHA="$OLD_SHA"
fi

NEW_SHA="$(git -C "$REPO_DIR" rev-parse HEAD)"

# Syntax-check all JS/MJS files before deploying
for f in "$REPO_DIR"/server/*.mjs "$REPO_DIR"/src/*.js; do
  [ -f "$f" ] || continue
  if ! node --check "$f" >/dev/null 2>&1; then
    log "error: syntax check failed on $f (commit $NEW_SHA), aborting sync"
    exit 1
  fi
done

# Decide if backend restart is needed (static-only updates won't interrupt live games!)
NEED_RESTART=0
if [ -z "$LOCAL_SHA" ] || [ "$LOCAL_SHA" = "$NEW_SHA" ]; then
  NEED_RESTART=0
else
  CHANGED="$(git -C "$REPO_DIR" diff --name-only "$LOCAL_SHA" "$NEW_SHA" 2>/dev/null || echo "src/")"
  if echo "$CHANGED" | grep -qE '^(src|server|migrations)/'; then
    NEED_RESTART=1
  fi
fi

# Atomically refresh code dirs while leaving data/ untouched
for d in public src migrations server; do
  rm -rf "${APP_DIR}/${d}.new" "${APP_DIR}/${d}.old"
  cp -r "${REPO_DIR}/${d}" "${APP_DIR}/${d}.new"
  [ -d "${APP_DIR}/${d}" ] && mv "${APP_DIR}/${d}" "${APP_DIR}/${d}.old"
  mv "${APP_DIR}/${d}.new" "${APP_DIR}/${d}"
  rm -rf "${APP_DIR}/${d}.old"
done

if [ "$NEED_RESTART" -eq 1 ]; then
  systemctl restart sichuan-mahjong
  sleep 1
  if curl -fsS --max-time 5 http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
    log "synced $NEW_SHA (backend restarted, health ok)"
  else
    log "error: synced $NEW_SHA but health check failed after restart"
    exit 1
  fi
else
  log "synced $NEW_SHA (static/no-restart)"
fi

echo "$NEW_SHA" > "$STATE_FILE"
