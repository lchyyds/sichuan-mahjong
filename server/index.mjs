/* Standalone Node.js production server for Alibaba Cloud ECS (reuses src/auth.js, src/admin.js, src/room.js unchanged) */
import "./cf-shim-loader.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { createSqliteD1 } from "./sqlite-d1.mjs";
import { createRoomManager } from "./room-host.mjs";

const {
  getSessionUser,
  handleLeaderboard,
  handleLogin,
  handleLogout,
  handleMe,
  handleRecordSolo,
  handleRegister,
  handleUpdateProfile,
  json,
} = await import("../src/auth.js");
const {
  handleAdminDeleteUser,
  handleAdminLogins,
  handleAdminMatches,
  handleAdminOverview,
  handleAdminRevokeSessions,
  handleAdminRoomInfo,
  handleAdminSetScore,
  handleAdminUsers,
} = await import("../src/admin.js");
const { MahjongRoom } = await import("../src/room.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const MIGRATIONS_DIR = path.join(ROOT, "migrations");
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DB_PATH = process.env.DB_PATH || path.join(ROOT, "data", "mahjong.sqlite");
const COTURN_HOST = process.env.COTURN_HOST || "";
const COTURN_SECRET = process.env.COTURN_SECRET || "";
const COTURN_PORT = process.env.COTURN_PORT || "3478";

const db = createSqliteD1(DB_PATH, MIGRATIONS_DIR);
const env = { DB: db };
const roomManager = createRoomManager(MahjongRoom, db, env);
env.ROOMS = roomManager;
const ctxShim = { exports: { MahjongRoom: roomManager } };

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function randomRoomCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1000 + (arr[0] % 9000));
}

function buildIceServers(userId) {
  const stun = [
    { urls: ["stun:stun.miwifi.com:3478", "stun:stun.qq.com:3478", "stun:stun.cloudflare.com:3478"] },
  ];
  if (!COTURN_HOST || !COTURN_SECRET) {
    return { iceServers: stun, turn: false };
  }
  const ttl = 14400;
  const expiry = Math.floor(Date.now() / 1000) + ttl;
  const username = `${expiry}:${String(userId).slice(0, 24)}`;
  const credential = crypto.createHmac("sha1", COTURN_SECRET).update(username).digest("base64");
  return {
    turn: true,
    ttl,
    iceServers: [
      { urls: [`stun:${COTURN_HOST}:${COTURN_PORT}`, "stun:stun.miwifi.com:3478"] },
      {
        urls: [
          `turn:${COTURN_HOST}:${COTURN_PORT}?transport=udp`,
          `turn:${COTURN_HOST}:${COTURN_PORT}?transport=tcp`,
        ],
        username,
        credential,
      },
    ],
  };
}

function toWebRequest(req) {
  const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || `127.0.0.1:${PORT}`;
  const fullUrl = `${proto}://${host}${req.url || "/"}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else headers.set(k, String(v));
  }
  const hasBody = ["POST", "PUT", "PATCH"].includes(req.method);
  return new Request(fullUrl, {
    method: req.method,
    headers,
    body: hasBody ? req : undefined,
    duplex: hasBody ? "half" : undefined,
  });
}

async function sendWebResponse(nodeRes, webRes) {
  nodeRes.statusCode = webRes.status;
  const setCookies = typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];
  for (const [k, v] of webRes.headers.entries()) {
    if (k.toLowerCase() === "set-cookie") continue;
    nodeRes.setHeader(k, v);
  }
  if (setCookies.length) nodeRes.setHeader("Set-Cookie", setCookies);
  nodeRes.setHeader("X-Content-Type-Options", "nosniff");
  const buf = Buffer.from(await webRes.arrayBuffer());
  nodeRes.end(buf);
}

function serveStatic(nodeReq, nodeRes, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname.split("?")[0]);
  } catch {
    nodeRes.statusCode = 400;
    nodeRes.end("Bad Request");
    return;
  }
  if (rel === "/") rel = "/index.html";
  if (rel === "/admin") rel = "/admin.html";
  const resolved = path.resolve(PUBLIC_DIR, "." + rel);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    nodeRes.statusCode = 403;
    nodeRes.end("Forbidden");
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    nodeRes.statusCode = 404;
    nodeRes.end("Not Found");
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  nodeRes.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  nodeRes.setHeader("X-Content-Type-Options", "nosniff");
  if (ext === ".html") nodeRes.setHeader("Cache-Control", "no-cache");
  else if (/\.(jpg|jpeg|png|webp|svg|ico)$/.test(ext)) nodeRes.setHeader("Cache-Control", "public, max-age=86400");
  else nodeRes.setHeader("Cache-Control", "public, max-age=300");
  if (nodeReq.method === "HEAD") {
    nodeRes.end();
    return;
  }
  fs.createReadStream(resolved).pipe(nodeRes);
}

async function handleApi(request) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/api/health") return json({ ok: true, ts: Date.now(), runtime: "node-ecs" });

  if (pathname === "/api/online" || pathname === "/api/online/leave") {
    const stub = roomManager.getByName("__presence__");
    const cid = url.searchParams.get("cid") || "";
    const leave = pathname.endsWith("/leave") || url.searchParams.get("leave") === "1";
    const q = new URLSearchParams();
    if (cid) q.set("cid", cid);
    if (leave) q.set("leave", "1");
    return await stub.fetch(new Request(`https://presence.internal/presence?${q.toString()}`));
  }

  if (pathname === "/api/auth/register" && method === "POST") return await handleRegister(request, env);
  if (pathname === "/api/auth/login" && method === "POST") return await handleLogin(request, env);
  if (pathname === "/api/auth/logout" && method === "POST") return await handleLogout(request, env);
  if (pathname === "/api/auth/me" && method === "GET") return await handleMe(request, env);
  if (pathname === "/api/profile" && method === "POST") return await handleUpdateProfile(request, env);
  if (pathname === "/api/leaderboard" && method === "GET") return await handleLeaderboard(request, env);
  if (pathname === "/api/solo/record" && method === "POST") return await handleRecordSolo(request, env);

  if (pathname === "/api/turn" && method === "GET") {
    const user = await getSessionUser(env, request);
    if (!user) return json({ error: "请先登录后再使用语音" }, 401);
    return json(buildIceServers(user.id));
  }

  if (pathname === "/api/admin/overview" && method === "GET") return await handleAdminOverview(request, env);
  if (pathname === "/api/admin/users" && method === "GET") return await handleAdminUsers(request, env);
  if (pathname === "/api/admin/logins" && method === "GET") return await handleAdminLogins(request, env);
  if (pathname === "/api/admin/matches" && method === "GET") return await handleAdminMatches(request, env);
  const adminScoreMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/score$/);
  if (adminScoreMatch && method === "POST") return await handleAdminSetScore(request, env, decodeURIComponent(adminScoreMatch[1]));
  const adminRevokeMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/revoke$/);
  if (adminRevokeMatch && method === "POST") return await handleAdminRevokeSessions(request, env, decodeURIComponent(adminRevokeMatch[1]));
  const adminDelMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/delete$/);
  if (adminDelMatch && method === "POST") return await handleAdminDeleteUser(request, env, decodeURIComponent(adminDelMatch[1]));
  const adminDelRestMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (adminDelRestMatch && method === "DELETE") return await handleAdminDeleteUser(request, env, decodeURIComponent(adminDelRestMatch[1]));
  const adminRoomMatch = pathname.match(/^\/api\/admin\/rooms\/(\d{4})$/);
  if (adminRoomMatch && method === "GET") return await handleAdminRoomInfo(request, env, ctxShim, adminRoomMatch[1]);

  if (pathname === "/api/rooms" && method === "POST") {
    const user = await getSessionUser(env, request);
    if (!user) return json({ error: "请先登录后再创建好友房" }, 401);
    for (let tries = 0; tries < 6; tries++) {
      const code = randomRoomCode();
      const info = await roomManager.getByName(code).fetch(new Request(`https://room.internal/info?code=${code}`)).then((r) => r.json());
      if (info.humans === 0 || info.phase === "lobby") return json({ code });
    }
    return json({ code: randomRoomCode() });
  }

  const roomInfoMatch = pathname.match(/^\/api\/rooms\/(\d{4})$/);
  if (roomInfoMatch && method === "GET") {
    const code = roomInfoMatch[1];
    return await roomManager.getByName(code).fetch(new Request(`https://room.internal/info?code=${code}`));
  }

  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = (req.url || "/").split("?")[0];
    if (pathname.startsWith("/api/")) {
      const webReq = toWebRequest(req);
      const webRes = await handleApi(webReq);
      if (webRes) return await sendWebResponse(res, webRes);
      return await sendWebResponse(res, json({ error: "Not Found" }, 404));
    }
    serveStatic(req, res, pathname);
  } catch (err) {
    console.log(JSON.stringify({ level: "error", event: "http_error", url: req.url, err: String(err && err.stack ? err.stack : err) }));
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "服务暂时出错，请稍后再试" }));
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", async (req, socket, head) => {
  try {
    const pathname = (req.url || "/").split("?")[0];
    const wsMatch = pathname.match(/^\/ws\/room\/(\d{4})$/);
    if (!wsMatch) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const webReq = toWebRequest(req);
    const user = await getSessionUser(env, webReq);
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const code = wsMatch[1];
    const fwdHeaders = new Headers();
    fwdHeaders.set("Upgrade", "websocket");
    fwdHeaders.set("x-user-id", user.id);
    fwdHeaders.set("x-user-nick", encodeURIComponent(user.nickname));
    if (user.avatar && user.avatar.startsWith("assets/")) {
      fwdHeaders.set("x-user-avatar", user.avatar);
      fwdHeaders.set("x-user-bio", encodeURIComponent(user.bio || ""));
      fwdHeaders.set("x-profile-complete", "1");
    } else {
      fwdHeaders.set("x-user-avatar", "assets/avatar_player.jpg");
    }

    wss.handleUpgrade(req, socket, head, async (ws) => {
      await roomManager.handleUpgrade(code, fwdHeaders, code, ws);
    });
  } catch (err) {
    console.log(JSON.stringify({ level: "error", event: "ws_upgrade_error", err: String(err) }));
    socket.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ level: "info", event: "server_started", host: HOST, port: PORT, db: DB_PATH, turn: !!COTURN_SECRET }));
});
