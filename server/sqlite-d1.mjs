import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function createSqliteD1(dbPath, migrationsDir) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  // Track applied migrations identically to Cloudflare D1
  db.exec(
    "CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);"
  );
  if (migrationsDir && fs.existsSync(migrationsDir)) {
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const done = db.prepare("SELECT name FROM _local_migrations WHERE name = ?").get(file);
      if (done) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      db.exec("BEGIN;");
      try {
        db.exec(sql);
        db.prepare("INSERT INTO _local_migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
        db.exec("COMMIT;");
        console.log(JSON.stringify({ level: "info", event: "migration_applied", file }));
      } catch (err) {
        db.exec("ROLLBACK;");
        throw err;
      }
    }
  }

  // Room KV table used by RoomHost
  db.exec(
    "CREATE TABLE IF NOT EXISTS _room_kv (room_code TEXT NOT NULL, key TEXT NOT NULL, val TEXT NOT NULL, PRIMARY KEY (room_code, key));"
  );

  function wrapStmt(sql, params = []) {
    return {
      bind(...args) {
        return wrapStmt(sql, args);
      },
      async first() {
        return db.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: db.prepare(sql).all(...params) };
      },
      async run() {
        const info = db.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      },
    };
  }

  return {
    raw: db,
    prepare(sql) {
      return wrapStmt(sql);
    },
    async batch(stmts) {
      db.exec("BEGIN;");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT;");
        return out;
      } catch (err) {
        db.exec("ROLLBACK;");
        throw err;
      }
    },
  };
}
