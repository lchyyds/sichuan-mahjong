-- Non-destructive migration: add admin flag and shift all existing accounts to 1000 default starting chips
-- (preserves every player's exact net win/loss delta without wiping data)
ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
UPDATE users SET score = score + 1000;
