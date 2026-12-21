-- Non-destructive bank-grade index & ledger optimization (preserves all existing users & matches)

-- 1. Composite index matching ORDER BY score DESC, wins DESC, games ASC (stops after LIMIT 20 instead of scanning all users)
DROP INDEX IF EXISTS idx_users_score;
CREATE INDEX IF NOT EXISTS idx_users_leaderboard ON users(score DESC, wins DESC, games ASC);

-- 2. Denormalized created_at on match_players (classic banking ledger pattern: (account_id, timestamp DESC))
ALTER TABLE match_players ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
UPDATE match_players
  SET created_at = COALESCE((SELECT m.created_at FROM matches m WHERE m.id = match_players.match_id), 0)
  WHERE created_at = 0;

DROP INDEX IF EXISTS idx_mp_user;
CREATE INDEX IF NOT EXISTS idx_mp_user_time ON match_players(user_id, created_at DESC);
