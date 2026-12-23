/* Hosts MahjongRoom Durable Object instances directly inside Node.js using SQLite + ws */
export function createRoomManager(MahjongRoomClass, db, env) {
  const rooms = new Map(); // name -> { instance, sockets, alarmTimer, alarmAt }
  let upgradeLock = Promise.resolve();

  function getOrCreate(name) {
    let entry = rooms.get(name);
    if (entry) return entry;

    const sockets = new Set();
    let alarmTimer = null;
    let alarmAt = 0;

    const ctx = {
      blockConcurrencyWhile(fn) {
        return fn();
      },
      acceptWebSocket(ws) {
        sockets.add(ws);
      },
      getWebSockets() {
        return [...sockets].filter((s) => !s._closed);
      },
      setWebSocketAutoResponse() {},
      storage: {
        sql: {
          exec(sql, ...params) {
            const norm = sql.trim();
            if (/^CREATE TABLE/i.test(norm)) {
              return { toArray: () => [] };
            }
            if (/^SELECT\s+val\s+FROM\s+room_state/i.test(norm)) {
              const row = db.raw
                .prepare("SELECT val FROM _room_kv WHERE room_code = ? AND key = 'state'")
                .get(name);
              return { toArray: () => (row ? [row] : []) };
            }
            if (/^INSERT OR REPLACE INTO room_state/i.test(norm)) {
              db.raw
                .prepare("INSERT OR REPLACE INTO _room_kv (room_code, key, val) VALUES (?, 'state', ?)")
                .run(name, params[0]);
              return { toArray: () => [] };
            }
            return { toArray: () => [] };
          },
        },
        async setAlarm(ts) {
          alarmAt = Number(ts) || 0;
          clearTimeout(alarmTimer);
          const delay = Math.max(20, alarmAt - Date.now());
          alarmTimer = setTimeout(async () => {
            alarmTimer = null;
            try {
              await entry.instance.alarm();
            } catch (err) {
              console.log(JSON.stringify({ level: "error", event: "room_alarm_error", room: name, err: String(err) }));
            }
          }, delay);
        },
        async deleteAlarm() {
          alarmAt = 0;
          clearTimeout(alarmTimer);
          alarmTimer = null;
        },
        async getAlarm() {
          return alarmAt || null;
        },
      },
    };

    entry = { instance: null, sockets, get alarmTimer() { return alarmTimer; }, ctx };
    entry.instance = new MahjongRoomClass(ctx, env);
    rooms.set(name, entry);
    return entry;
  }

  function makeWsAdapter(realWs, onCloseCb) {
    let attachment = null;
    const adapter = {
      _closed: false,
      send(data) {
        if (!adapter._closed && realWs.readyState === 1) {
          realWs.send(data);
        }
      },
      close(code = 1000, reason = "") {
        if (adapter._closed) return;
        adapter._closed = true;
        try {
          realWs.close(code, reason);
        } catch {}
        onCloseCb && onCloseCb(adapter);
      },
      serializeAttachment(v) {
        attachment = structuredClone(v);
      },
      deserializeAttachment() {
        return attachment;
      },
    };
    return adapter;
  }

  return {
    getByName(name) {
      return {
        async fetch(request) {
          const entry = getOrCreate(name);
          return entry.instance.fetch(request);
        },
      };
    },
    async handleUpgrade(name, fwdHeaders, code, realWs) {
      const prevLock = upgradeLock;
      let release;
      upgradeLock = new Promise((r) => { release = r; });
      await prevLock;

      const entry = getOrCreate(name);
      const instance = entry.instance;
      const prevPair = globalThis.WebSocketPair;
      const OrigRes = globalThis.Response;
      const adapter = makeWsAdapter(realWs, () => {
        entry.sockets.delete(adapter);
      });
      globalThis.WebSocketPair = class {
        constructor() {
          this[0] = { _client: true };
          this[1] = adapter;
        }
      };
      globalThis.Response = class extends OrigRes {
        constructor(body, init) {
          if (init && init.status === 101) {
            super(null, { status: 200 });
            Object.defineProperty(this, "status", { value: 101 });
            return;
          }
          super(body, init);
        }
      };

      let res;
      try {
        const req = new Request(`https://room.internal/ws?code=${code}`, {
          method: "GET",
          headers: fwdHeaders,
        });
        res = await instance.fetch(req);
      } finally {
        globalThis.Response = OrigRes;
        globalThis.WebSocketPair = prevPair;
        release();
      }

      if (!res || res.status !== 101) {
        let reason = "rejected";
        try {
          if (res) {
            const d = await res.json();
            if (d && d.error) reason = String(d.error).slice(0, 36);
          }
        } catch {}
        try { realWs.close(1008, reason); } catch {}
        return res;
      }

      realWs.on("message", async (raw) => {
        const text = typeof raw === "string" ? raw : raw.toString("utf8");
        if (text === "ping") {
          if (realWs.readyState === 1) realWs.send("pong");
          return;
        }
        try {
          await instance.webSocketMessage(adapter, text);
        } catch (err) {
          console.log(JSON.stringify({ level: "error", event: "ws_msg_error", room: name, err: String(err) }));
        }
      });
      realWs.on("close", async () => {
        if (adapter._closed) return;
        adapter._closed = true;
        entry.sockets.delete(adapter);
        try {
          await instance.webSocketClose(adapter);
        } catch {}
      });
      realWs.on("error", async () => {
        if (adapter._closed) return;
        adapter._closed = true;
        entry.sockets.delete(adapter);
        try {
          await instance.webSocketError(adapter);
        } catch {}
      });

      return res;
    },
  };
}
