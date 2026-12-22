/* Imports exported Cloudflare D1 snapshot JSON cleanly into SQLite (idempotent INSERT OR IGNORE) */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSqliteD1 } from "./sqlite-d1.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const dbPath = process.env.DB_PATH || path.join(ROOT, "data", "mahjong.sqlite");
const dumpPath = process.argv[2] || path.join(ROOT, "data", "d1-export.json");

if (!fs.existsSync(dumpPath)) {
  console.error("Missing export file:", dumpPath);
  process.exit(1);
}

const dump = JSON.parse(fs.readFileSync(dumpPath, "utf8"));
const d1 = createSqliteD1(dbPath, path.join(ROOT, "migrations"));
const db = d1.raw;

db.exec("BEGIN;");
try {
  const insUser = db.prepare(
    `INSERT OR IGNORE INTO users
     (id, username, nickname, avatar, bio, password_hash, password_salt, score, games, wins, best_fan, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const u of dump.users || []) {
    insUser.run(
      u.id, u.username, u.nickname, u.avatar || "assets/avatar_player.jpg", u.bio || "",
      u.password_hash, u.password_salt, u.score ?? 1000, u.games || 0, u.wins || 0, u.best_fan || 0,
      u.is_admin ? 1 : 0, u.created_at || Date.now()
    );
  }
  const insMatch = db.prepare(
    "INSERT OR IGNORE INTO matches (id, mode, room_code, round_no, players_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  for (const m of dump.matches || []) {
    insMatch.run(m.id, m.mode, m.room_code, m.round_no || 1, m.players_json || "[]", m.created_at || Date.now());
  }
  const insMp = db.prepare(
    "INSERT OR IGNORE INTO match_players (match_id, user_id, delta, won, fan, fan_name, grade, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  for (const mp of dump.match_players || []) {
    insMp.run(mp.match_id, mp.user_id, mp.delta || 0, mp.won ? 1 : 0, mp.fan || 0, mp.fan_name || "", mp.grade ?? null, mp.created_at || 0);
  }
  db.exec("COMMIT;");
} catch (err) {
  db.exec("ROLLBACK;");
  throw err;
}

console.log(
  "Import complete:",
  db.prepare("SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM matches) AS matches, (SELECT COUNT(*) FROM match_players) AS match_players").get()
);
