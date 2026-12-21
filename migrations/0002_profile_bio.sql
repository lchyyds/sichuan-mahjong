-- Non-destructive migration: add optional player bio column (preserves all existing users & matches)
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
