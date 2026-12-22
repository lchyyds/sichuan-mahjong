/* 后端全链路测试：真实 SQLite 验证 D1 Schema + 认证系统 + Durable Object 权威麻将房（防作弊 + AI 补位 + 零和结算） */
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { register } from "node:module";
import {
  handleRegister,
  handleLogin,
  handleLogout,
  handleMe,
  handleLeaderboard,
  handleRecordSolo,
} from "../src/auth.js";

// Shim `cloudflare:workers` so src/room.js runs directly in Node tests
const shimCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") {
    return { shortCircuit: true, url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }" };
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(shimCode)}`);

// Shim global Response for Cloudflare's `status: 101` WebSocket upgrade
const OrigResponse = globalThis.Response;
globalThis.Response = class extends OrigResponse {
  constructor(body, init) {
    if (init && init.status === 101) {
      super(null, { status: 200 });
      Object.defineProperty(this, "status", { value: 101 });
      this.webSocket = init.webSocket;
      return;
    }
    super(body, init);
  }
};

// Shim global WebSocketPair & WebSocketRequestResponsePair
globalThis.WebSocketRequestResponsePair = class {
  constructor(req, res) { this.req = req; this.res = res; }
};
globalThis.WebSocketPair = class {
  constructor() {
    const make = (peer) => ({
      _att: null,
      _msgs: [],
      _sent: [],
      _closed: false,
      send(d) { if (!this._closed) { this._sent.push(d); if (peer) peer._msgs.push(d); } },
      close() { this._closed = true; },
      serializeAttachment(v) { this._att = structuredClone(v); },
      deserializeAttachment() { return this._att; },
    });
    const a = make(null);
    const b = make(a);
    // circular reference to push into peer's inbox
    a.send = (d) => { if (!a._closed) b._msgs.push(d); };
    this[0] = a; // client
    this[1] = b; // server
    this[Symbol.iterator] = function* () { yield a; yield b; };
  }
};

// Real SQLite-backed D1 mock
function createMockD1() {
  const db = new DatabaseSync(":memory:");
  const schema = fs.readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  db.exec(schema);
  const schema2 = fs.readFileSync(new URL("../migrations/0002_profile_bio.sql", import.meta.url), "utf8");
  db.exec(schema2);
  const schema3 = fs.readFileSync(new URL("../migrations/0003_bank_grade_indexes.sql", import.meta.url), "utf8");
  db.exec(schema3);
  const schema4 = fs.readFileSync(new URL("../migrations/0004_default_score_and_admin.sql", import.meta.url), "utf8");
  db.exec(schema4);

  function wrapStmt(sql, params = []) {
    return {
      bind(...args) { return wrapStmt(sql, args); },
      async first() {
        const stmt = db.prepare(sql);
        const row = stmt.get(...params);
        return row ?? null;
      },
      async all() {
        const stmt = db.prepare(sql);
        return { results: stmt.all(...params) };
      },
      async run() {
        const stmt = db.prepare(sql);
        const info = stmt.run(...params);
        return { success: true, meta: { changes: info.changes } };
      },
    };
  }
  return {
    prepare(sql) { return wrapStmt(sql); },
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

function makeReq(path, method = "GET", body = null, cookie = "") {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  return new Request(`https://mahjong.example.com${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

function extractCookie(res) {
  const sc = res.headers.get("Set-Cookie");
  if (!sc) return "";
  return sc.split(";")[0];
}

// ===== 1. Auth & D1 tests =====
const env = { DB: createMockD1() };

const r1 = await handleRegister(
  makeReq("/api/auth/register", "POST", { username: "alice", password: "password123", nickname: "阿丽" }),
  env
);
assert.equal(r1.status, 201);
const cookieA = extractCookie(r1);
const d1 = await r1.json();
assert.equal(d1.user.nickname, "阿丽");
assert.equal(d1.user.score, 1000);

// Duplicate username rejected
const rDup = await handleRegister(
  makeReq("/api/auth/register", "POST", { username: "ALICE", password: "password123" }),
  env
);
assert.equal(rDup.status, 409);

// Wrong password rejected
const rBad = await handleLogin(
  makeReq("/api/auth/login", "POST", { username: "alice", password: "wrongpassword" }),
  env
);
assert.equal(rBad.status, 401);

// Valid login works
const rLog = await handleLogin(
  makeReq("/api/auth/login", "POST", { username: "alice", password: "password123" }),
  env
);
assert.equal(rLog.status, 200);

// Register Bob
const r2 = await handleRegister(
  makeReq("/api/auth/register", "POST", { username: "bob", password: "password456", nickname: "老张" }),
  env
);
assert.equal(r2.status, 201);
const cookieB = extractCookie(r2);
const d2 = await r2.json();

// Solo match record updates Alice's cloud stats
const rSolo = await handleRecordSolo(
  makeReq("/api/solo/record", "POST", { delta: 12, won: true, fan: 2, fanName: "清一色", grade: "S", roundNo: 1 }, cookieA),
  env
);
assert.equal(rSolo.status, 200);
const dSolo = await rSolo.json();
assert.equal(dSolo.user.score, 1012);
assert.equal(dSolo.user.games, 1);
assert.equal(dSolo.user.wins, 1);
assert.equal(dSolo.user.bestFan, 2);

const meA = await (await handleMe(makeReq("/api/auth/me", "GET", null, cookieA), env)).json();
assert.equal(meA.recent.length, 1);
assert.equal(meA.recent[0].grade, "S");

// Privacy leaderboard: unauthenticated rejected (401); Alice sees ONLY herself before playing with strangers
const lbUnauth = await handleLeaderboard(makeReq("/api/leaderboard", "GET"), env);
assert.equal(lbUnauth.status, 401);
const lb = await (await handleLeaderboard(makeReq("/api/leaderboard", "GET", null, cookieA), env)).json();
assert.equal(lb.list.length, 1);
assert.equal(lb.list[0].nickname, "阿丽");
assert.equal(lb.list[0].score, 1012);
assert.equal(lb.list[0].isMe, true);

// Logout clears session
await handleLogout(makeReq("/api/auth/logout", "POST", null, cookieA), env);
const meAfter = await (await handleMe(makeReq("/api/auth/me", "GET", null, cookieA), env)).json();
assert.equal(meAfter.user, null);

// XSS nickname sanitization check
const rXss = await handleRegister(
  makeReq("/api/auth/register", "POST", { username: "carol", password: "password789", nickname: '<img src=x onerror=1>' }),
  env
);
assert.equal(rXss.status, 201);
const dXss = await rXss.json();
assert(!/[<>]/.test(dXss.user.nickname), `XSS chars should be stripped from nickname, got ${dXss.user.nickname}`);

// Simple/casual 1-char username & password allowed
const rSimple = await handleRegister(
  makeReq("/api/auth/register", "POST", { username: "王!", password: "1" }),
  env
);
assert.equal(rSimple.status, 201);
const dSimple = await rSimple.json();
assert.equal(dSimple.user.nickname, "王!");

console.log("✅ Auth + D1 SQLite schema + XSS sanitization + simple creds + leaderboard + solo record tests passed!");

// ===== 2. Durable Object MahjongRoom authoritative simulation =====
const { MahjongRoom } = await import("../src/room.js");

function createMockDOState() {
  const db = new DatabaseSync(":memory:");
  const sockets = [];
  let alarm = null;
  return {
    blockConcurrencyWhile(fn) { return fn(); },
    acceptWebSocket(ws) { sockets.push(ws); },
    getWebSockets() { return sockets.filter((s) => !s._closed); },
    setWebSocketAutoResponse() {},
    storage: {
      sql: {
        exec(sql, ...params) {
          if (/^\s*SELECT/i.test(sql)) {
            return { toArray: () => db.prepare(sql).all(...params) };
          }
          db.prepare(sql).run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm(t) { alarm = t; },
      async deleteAlarm() { alarm = null; },
      getAlarm() { return alarm; },
    },
  };
}

const doState = createMockDOState();
const room = new MahjongRoom(doState, env);

async function joinPlayer(user) {
  const req = new Request("https://room.internal/ws?code=8848", {
    headers: {
      Upgrade: "websocket",
      "x-user-id": user.id,
      "x-user-nick": encodeURIComponent(user.nickname),
      "x-user-avatar": user.avatar,
      "x-user-bio": encodeURIComponent(user.bio || ""),
      "x-profile-complete": user.avatar && user.avatar.startsWith("assets/") ? "1" : "0",
    },
  });
  await room.fetch(req);
  const ws = doState.getWebSockets().at(-1);
  return ws;
}

const wsA = await joinPlayer(d1.user);
const wsB = await joinPlayer(d2.user);
assert.equal(room.room.players.filter((p) => !p.isAI).length, 2);
assert.equal(room.room.players.filter((p) => p.isAI).length, 2);

// Duplicate tab reconnect closes old socket cleanly
const oldWsA = wsA;
const wsA2 = await joinPlayer(d1.user);
assert.equal(oldWsA._closed, true, "Stale duplicate socket for same userId should be closed on reconnect");
assert.equal(wsA2._closed, false, "New socket should remain open");

// Verify WebRTC signaling relay stamps fromSeat & delivers strictly to target player
wsB._sent.length = 0;
await room.webSocketMessage(wsA2, JSON.stringify({ type: "rtc", toSeat: 1, data: { sdp: { type: "offer", sdp: "v=0" } } }));
const rtcMsg = wsB._sent.map((s) => JSON.parse(s)).find((m) => m.type === "rtc");
assert(rtcMsg && rtcMsg.fromSeat === 0 && rtcMsg.data.sdp.type === "offer", "WebRTC signal should relay with server-stamped fromSeat=0");

// Verify live profile update (avatar data URL + nickname + bio)
await room.webSocketMessage(wsA2, JSON.stringify({ type: "profile", nickname: "川中雀王", bio: "不服来战", avatar: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" }));
assert.equal(room.room.players[0].name, "川中雀王");
assert.equal(room.room.players[0].bio, "不服来战");

// Host Alice starts the game
await room.webSocketMessage(wsA2, JSON.stringify({ type: "start" }));
assert.equal(room.room.phase, "swap");

// Anti-cheat privacy check: Alice CANNOT see Bob's / AI's hands
const viewA = room.buildViewFor(d1.user.id);
const viewB = room.buildViewFor(d2.user.id);
assert.equal(viewA.players[0].hand.length, 14);
assert.deepEqual(viewA.players[1].hand, []);
assert.equal(viewA.players[1].handCount, 13);
assert.deepEqual(viewA.players[2].hand, []);
assert.deepEqual(viewA.players[3].hand, []);
assert.equal(viewB.players[1].hand.length, 13);
assert.deepEqual(viewB.players[0].hand, []);

// Drive entire round to completion using valid human moves + AI alarms!
function pickSameSuit3(hand) {
  for (let s = 0; s < 3; s++) {
    const arr = hand.filter((t) => ((t / 9) | 0) === s);
    if (arr.length >= 3) return arr.slice(0, 3);
  }
  throw new Error("no 3 tiles of same suit");
}

let steps = 0;
while (room.room.phase !== "end" && steps < 400) {
  steps++;
  const va = room.buildViewFor(d1.user.id);
  const vb = room.buildViewFor(d2.user.id);
  if (room.room.phase === "swap") {
    if (va.pending) await room.webSocketMessage(wsA2, JSON.stringify({ type: "swap", tiles: pickSameSuit3(va.players[0].hand) }));
    if (vb.pending) await room.webSocketMessage(wsB, JSON.stringify({ type: "swap", tiles: pickSameSuit3(vb.players[1].hand) }));
  } else if (room.room.phase === "dingque") {
    if (va.pending) await room.webSocketMessage(wsA2, JSON.stringify({ type: "dingque", suit: 0 }));
    if (vb.pending) await room.webSocketMessage(wsB, JSON.stringify({ type: "dingque", suit: 1 }));
  } else if (room.room.phase === "play") {
    let acted = false;
    for (const [ws, v] of [[wsA2, va], [wsB, vb]]) {
      if (!v.pending) continue;
      if (v.pending.kind === "self") {
        const d = v.pending.data;
        const action = d.canZimo ? { type: "zimo" } : { type: "discard", tile: d.discardable[0] };
        await room.webSocketMessage(ws, JSON.stringify({ type: "self", action }));
        acted = true;
      } else if (v.pending.kind === "respond") {
        const o = v.pending.data.opts;
        await room.webSocketMessage(ws, JSON.stringify({ type: "respond", action: o.hu ? "hu" : "pass" }));
        acted = true;
      }
    }
    if (!acted) {
      await room.alarm();
    }
  }
}

assert.equal(room.room.phase, "end", "Round should finish cleanly");
const sumDelta = room.room.players.reduce((s, p) => s + p.delta, 0);
assert.equal(sumDelta, 0, `Online room scores must be zero-sum, got ${sumDelta}`);

// Verify D1 recorded the online room match for BOTH Alice and Bob!
const aliceAfter = await env.DB.prepare("SELECT score, games FROM users WHERE id = ?").bind(d1.user.id).first();
const bobAfter = await env.DB.prepare("SELECT score, games FROM users WHERE id = ?").bind(d2.user.id).first();
assert.equal(aliceAfter.games, 2); // 1 solo + 1 room
assert.equal(bobAfter.games, 1);   // 1 room
assert.equal(aliceAfter.score, 1012 + room.room.players[0].delta);
assert.equal(bobAfter.score, 1000 + room.room.players[1].delta);

// Free-text chat history test (longer than 32 chars stored safely in room chats)
await room.webSocketMessage(wsA2, JSON.stringify({ type: "chat", text: "大家好呀！这把必须血战到底，谁先胡牌谁请喝盖碗茶！" }));
const chatView = room.buildViewFor(d2.user.id);
assert(Array.isArray(chatView.chats) && chatView.chats.length === 1 && chatView.chats[0].text.includes("盖碗茶"));

// Privacy leaderboard AFTER Alice & Bob shared a room: Alice sees Alice & Bob ONLY (NOT Carol/Dave strangers!)
const rLogA = await handleLogin(makeReq("/api/auth/login", "POST", { username: "alice", password: "password123" }), env);
const cookieA2 = extractCookie(rLogA);
const lbFriends = await (await handleLeaderboard(makeReq("/api/leaderboard", "GET", null, cookieA2), env)).json();
assert.equal(lbFriends.list.length, 2, "Privacy leaderboard should show ONLY Alice and Bob who played together");
assert(lbFriends.list.some((x) => x.nickname === "老张") && !lbFriends.list.some((x) => x.nickname === "王!"));

console.log(`✅ Online Durable Object room full game finished in ${steps} steps! Zero-sum=0, chat history, privacy leaderboard, D1 persisted (Alice=${aliceAfter.score}, Bob=${bobAfter.score})!`);

// ===== 4. Admin API authorization tests =====
const { handleAdminOverview, handleAdminUsers, handleAdminSetScore, handleAdminRevokeSessions, handleAdminMatches } = await import("../src/admin.js");
assert.equal((await handleAdminOverview(makeReq("/api/admin/overview", "GET"), env)).status, 401);
assert.equal((await handleAdminOverview(makeReq("/api/admin/overview", "GET", null, cookieA2), env)).status, 403);
await env.DB.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").bind(d1.user.id).run();
const ovRes = await handleAdminOverview(makeReq("/api/admin/overview", "GET", null, cookieA2), env);
assert.equal(ovRes.status, 200);
const ovData = await ovRes.json();
assert.equal(ovData.stats.totalUsers, 4);
const usersRes = await (await handleAdminUsers(makeReq("/api/admin/users?q=老张", "GET", null, cookieA2), env)).json();
assert.equal(usersRes.list.length, 1);
assert(!("password_hash" in usersRes.list[0]) && !("password_salt" in usersRes.list[0]), "Admin users API must never leak password hashes");
const setScoreRes = await handleAdminSetScore(makeReq(`/api/admin/users/${d2.user.id}/score`, "POST", { score: 2500 }, cookieA2), env, d2.user.id);
assert.equal(setScoreRes.status, 200);
const bobCheck = await env.DB.prepare("SELECT score FROM users WHERE id = ?").bind(d2.user.id).first();
assert.equal(bobCheck.score, 2500);
assert.equal((await handleAdminMatches(makeReq("/api/admin/matches", "GET", null, cookieA2), env)).status, 200);
assert.equal((await handleAdminRevokeSessions(makeReq(`/api/admin/users/${d2.user.id}/revoke`, "POST", null, cookieA2), env, d2.user.id)).status, 200);
console.log("✅ Admin API (401/403/overview/users/no-hash-leak/setScore/matches/revoke) passed!");

// ===== 3. /api/turn auth + STUN fallback + TURN credential generation =====
const { handleTurn } = await import("../src/index.js");

// Unauthenticated request rejected with 401
const rTurnUnauth = await handleTurn(makeReq("/api/turn", "GET"), env);
assert.equal(rTurnUnauth.status, 401);

// Logged-in request without TURN secrets falls back cleanly to STUN (use cookieA2 since Bob was revoked by admin test)
const rTurnFallback = await handleTurn(makeReq("/api/turn", "GET", null, cookieA2), env);
assert.equal(rTurnFallback.status, 200);
assert.equal(rTurnFallback.headers.get("Cache-Control"), "no-store");
const dTurnFb = await rTurnFallback.json();
assert.equal(dTurnFb.turn, false);
assert(Array.isArray(dTurnFb.iceServers) && dTurnFb.iceServers.length >= 1);

// Logged-in request with TURN secrets calls Cloudflare Realtime TURN API and returns iceServers
const origFetch = globalThis.fetch;
let seenUrl = "";
let seenAuth = "";
let seenCookie = "";
globalThis.fetch = async (url, init) => {
  seenUrl = String(url);
  seenAuth = init.headers.Authorization;
  seenCookie = init.headers.Cookie || "";
  return new OrigResponse(JSON.stringify({
    iceServers: [
      { urls: ["stun:stun.cloudflare.com:3478"] },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u1", credential: "p1" },
    ],
  }), {
    status: 201,
    headers: { "Content-Type": "application/json", "Set-Cookie": "cf_turn=abc; Path=/; HttpOnly" },
  });
};
try {
  const turnEnv = { DB: env.DB, TURN_KEY_ID: "kid123", TURN_KEY_API_TOKEN: "k1_secret" };
  const rTurnOk1 = await handleTurn(makeReq("/api/turn", "GET", null, cookieA2), turnEnv);
  assert.equal(rTurnOk1.status, 200);
  const dTurnOk1 = await rTurnOk1.json();
  assert.equal(dTurnOk1.turn, true);
  assert.equal(dTurnOk1.iceServers.length, 2);
  assert(seenUrl.includes("/v1/turn/keys/kid123/credentials/generate-ice-servers"));
  assert.equal(seenAuth, "Bearer k1_secret");

  // Second call reuses warm-isolate turn cookie
  const rTurnOk2 = await handleTurn(makeReq("/api/turn", "GET", null, cookieA2), turnEnv);
  assert.equal(rTurnOk2.status, 200);
  assert.equal(seenCookie, "cf_turn=abc");
} finally {
  globalThis.fetch = origFetch;
}
console.log("✅ /api/turn auth (401), STUN fallback, TURN credential generation & cookie reuse passed!");

// ===== 5. Global presence counter (reserved "__presence__" instance, zero SQLite writes) =====
const presRoom = new MahjongRoom(createMockDOState(), env);
const p1 = await (await presRoom.fetch(new Request("https://presence.internal/presence?cid=client_aaa111"))).json();
const p2 = await (await presRoom.fetch(new Request("https://presence.internal/presence?cid=client_bbb222"))).json();
assert.equal(p1.online, 1);
assert.equal(p2.online, 2);
const pLeave = await (await presRoom.fetch(new Request("https://presence.internal/presence?leave=1&cid=client_aaa111"))).json();
assert.equal(pLeave.online, 1);
assert.equal(presRoom.room, null, "Presence endpoint must never initialize or write room SQLite state");
console.log("✅ Global online presence counter (join/count/leave/no-SQLite) passed!");

// ===== 6. Stale offline lobby seat cleanup =====
const ghostRoom = new MahjongRoom(createMockDOState(), env);
const gWs = await (async () => {
  const req = new Request("https://room.internal/ws?code=9999", {
    headers: { Upgrade: "websocket", "x-user-id": d1.user.id, "x-user-nick": encodeURIComponent("幽灵测试"), "x-profile-complete": "1" },
  });
  await ghostRoom.fetch(req);
  return ghostRoom.ctx.getWebSockets()[0];
})();
gWs._closed = true;
ghostRoom.room.players[0].offlineAt = Date.now() - 15_000;
const gInfo = await (await ghostRoom.fetch(new Request("https://room.internal/info?code=9999"))).json();
assert.equal(gInfo.humans, 0, "Stale offline ghost seat in lobby should be auto-evicted");
console.log("✅ Stale offline lobby ghost-seat auto-cleanup passed!");
