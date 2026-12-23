/* 安全账号与会话系统：Web Crypto PBKDF2 + D1 持久化（零第三方依赖） */

const SESSION_COOKIE = "scmj_sid";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERS = 100000;
export const DEFAULT_SCORE = 1000;

export const ALLOWED_AVATARS = new Set([
  "assets/avatar_player.jpg",
  "assets/avatar_girl.jpg",
  "assets/avatar_uncle.jpg",
  "assets/avatar_panda.jpg",
]);

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return arr;
}

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hash));
}

export async function hashPassword(password, saltHex) {
  const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERS, hash: "SHA-256" },
    key,
    256
  );
  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(new Uint8Array(bits)),
  };
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function parseCookie(header, name) {
  if (!header) return null;
  const parts = header.split(";");
  for (const p of parts) {
    const idx = p.indexOf("=");
    if (idx < 0) continue;
    const k = p.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(p.slice(idx + 1).trim());
  }
  return null;
}

export function extractToken(request) {
  const auth = request.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const url = new URL(request.url);
  const qTok = url.searchParams.get("token");
  if (qTok) return qTok;
  return parseCookie(request.headers.get("Cookie"), SESSION_COOKIE);
}

function sessionCookieHeader(token, request, clear = false) {
  const isHttps = new URL(request.url).protocol === "https:";
  const maxAge = clear ? 0 : Math.floor(SESSION_TTL_MS / 1000);
  const val = clear ? "" : encodeURIComponent(token);
  return `${SESSION_COOKIE}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps ? "; Secure" : ""}`;
}

export async function createSession(env, userId) {
  const raw = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(raw);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
  )
    .bind(tokenHash, userId, expiresAt, now)
    .run();
  return raw;
}

function cleanBio(b) {
  return String(b || "").replace(/[<>&"'`]/g, "").trim().slice(0, 50);
}

function cleanAvatar(av) {
  if (ALLOWED_AVATARS.has(av)) return av;
  if (typeof av === "string" && av.length <= 65000 && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(av)) {
    return av;
  }
  return null;
}

export async function getSessionUser(env, request) {
  const token = extractToken(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.nickname, u.avatar, u.bio, u.score, u.games, u.wins, u.best_fan, u.is_admin, u.created_at, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  const { expires_at, ...user } = row;
  return user;
}

function cleanUsername(u) {
  return String(u || "").trim();
}

function cleanNickname(n, fallback) {
  const s = String(n || fallback || "").replace(/[<>&"'`]/g, "").trim().slice(0, 16);
  return s || String(fallback || "牌友").replace(/[<>&"'`]/g, "").slice(0, 16) || "牌友";
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    avatar: u.avatar,
    bio: u.bio || "",
    score: u.score,
    games: u.games,
    wins: u.wins,
    bestFan: u.best_fan,
    isAdmin: !!u.is_admin,
  };
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return sanitizeIp(cfIp);
  const realIp = request.headers.get("X-Real-IP");
  if (realIp) return sanitizeIp(realIp);
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) {
    // Use the last hop appended by our single-hop Nginx proxy to avoid spoofed left-most headers
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return sanitizeIp(parts[parts.length - 1]);
  }
  return "";
}

function sanitizeIp(raw) {
  const ip = String(raw || "").trim().slice(0, 64);
  return /^[0-9a-fA-F:.\[\]]+$/.test(ip) ? ip : "";
}

export function parseDevice(uaRaw) {
  const ua = String(uaRaw || "");
  if (!ua) return "未知设备";
  let dev = "其他设备";
  let os = "";
  if (/iPhone/i.test(ua)) {
    dev = "iPhone";
    const m = ua.match(/OS (\d+[_.]\d+)/i);
    if (m) os = "iOS " + m[1].replace("_", ".");
  } else if (/iPad/i.test(ua)) {
    dev = "iPad";
    const m = ua.match(/OS (\d+[_.]\d+)/i);
    if (m) os = "iPadOS " + m[1].replace("_", ".");
  } else if (/Android/i.test(ua)) {
    dev = "安卓手机";
    if (/HarmonyOS/i.test(ua)) os = "HarmonyOS";
    else {
      const m = ua.match(/Android (\d+(?:\.\d+)?)/i);
      if (m) os = "Android " + m[1];
    }
  } else if (/Windows NT 10/i.test(ua)) {
    dev = "Windows 电脑";
  } else if (/Windows/i.test(ua)) {
    dev = "Windows 电脑";
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    dev = "Mac 电脑";
  } else if (/Linux/i.test(ua)) {
    dev = "Linux";
  }

  let browser = "";
  if (/MicroMessenger/i.test(ua)) browser = "微信";
  else if (/QQ\//i.test(ua) || /MQQBrowser/i.test(ua)) browser = "QQ";
  else if (/Edg(A|iOS)?\//i.test(ua)) browser = "Edge";
  else if (/CriOS|Chrome\//i.test(ua)) browser = "Chrome";
  else if (/FxiOS|Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  return [dev, os, browser].filter(Boolean).join(" · ").slice(0, 64);
}

async function recordLoginAudit(env, userId, action, request, now) {
  const ip = getClientIp(request);
  const ua = String(request.headers.get("User-Agent") || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 240);
  const device = parseDevice(ua);
  const logId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE users SET last_login_ip = ?, last_login_device = ?, last_login_at = ? WHERE id = ?"
    ).bind(ip, device, now, userId),
    env.DB.prepare(
      "INSERT INTO login_logs (id, user_id, action, ip, device, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(logId, userId, action, ip, device, ua, now),
  ]);
}

export async function handleRegister(request, env) {
  const body = await readJson(request);
  if (!body) return json({ error: "请求格式错误" }, 400);
  const rawUser = cleanUsername(body.username);
  const password = String(body.password || "");
  if (rawUser.length < 1 || rawUser.length > 32) {
    return json({ error: "用户名不能为空（最多 32 位，中英文/数字/符号都可以）" }, 400);
  }
  if (password.length < 1 || password.length > 64) {
    return json({ error: "密码不能为空（最多 64 位）" }, 400);
  }
  const usernameKey = rawUser.toLowerCase();
  const exists = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(usernameKey).first();
  if (exists) return json({ error: "该用户名已被注册" }, 409);

  const nickname = cleanNickname(body.nickname, rawUser);
  const avatar = cleanAvatar(body.avatar) || "assets/avatar_player.jpg";
  const bio = cleanBio(body.bio);
  const { saltHex, hashHex } = await hashPassword(password);
  const id = crypto.randomUUID();
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO users (id, username, nickname, avatar, bio, password_hash, password_salt, score, games, wins, best_fan, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?)`
  )
    .bind(id, usernameKey, nickname, avatar, bio, hashHex, saltHex, DEFAULT_SCORE, now)
    .run();

  const token = await createSession(env, id);
  await recordLoginAudit(env, id, "register", request, now);
  const user = { id, username: usernameKey, nickname, avatar, bio, score: DEFAULT_SCORE, games: 0, wins: 0, best_fan: 0, is_admin: 0 };
  return json(
    { user: publicUser(user) },
    201,
    { "Set-Cookie": sessionCookieHeader(token, request) }
  );
}

export async function handleLogin(request, env) {
  const body = await readJson(request);
  if (!body) return json({ error: "请求格式错误" }, 400);
  const usernameKey = cleanUsername(body.username).toLowerCase();
  const password = String(body.password || "");
  if (!usernameKey || !password) return json({ error: "请输入用户名和密码" }, 400);

  const row = await env.DB.prepare(
    `SELECT id, username, nickname, avatar, bio, password_hash, password_salt, score, games, wins, best_fan, is_admin
     FROM users WHERE username = ?`
  ).bind(usernameKey).first();
  if (!row) return json({ error: "用户名或密码错误" }, 401);

  const { hashHex } = await hashPassword(password, row.password_salt);
  if (!timingSafeEqualHex(hashHex, row.password_hash)) {
    return json({ error: "用户名或密码错误" }, 401);
  }

  const token = await createSession(env, row.id);
  await recordLoginAudit(env, row.id, "login", request, Date.now());
  return json(
    { user: publicUser(row) },
    200,
    { "Set-Cookie": sessionCookieHeader(token, request) }
  );
}

export async function handleLogout(request, env) {
  const token = extractToken(request);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader("", request, true) });
}

export async function handleMe(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return json({ user: null }, 200);
  const recent = await env.DB.prepare(
    `SELECT m.id, m.mode, m.room_code, m.round_no, mp.created_at,
            mp.delta, mp.won, mp.fan, mp.fan_name, mp.grade
     FROM match_players mp
     JOIN matches m ON m.id = mp.match_id
     WHERE mp.user_id = ?
     ORDER BY mp.created_at DESC
     LIMIT 15`
  )
    .bind(user.id)
    .all();
  return json({
    user: publicUser(user),
    recent: (recent.results || []).map((r) => ({
      id: r.id,
      mode: r.mode,
      roomCode: r.room_code,
      roundNo: r.round_no,
      delta: r.delta,
      won: !!r.won,
      fan: r.fan,
      fanName: r.fan_name,
      grade: r.grade,
      createdAt: r.created_at,
    })),
  });
}

export async function handleUpdateProfile(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: "请先登录" }, 401);
  const body = await readJson(request);
  if (!body) return json({ error: "请求格式错误" }, 400);
  const nickname = cleanNickname(body.nickname ?? user.nickname, user.nickname);
  const avatar = body.avatar !== undefined ? (cleanAvatar(body.avatar) || user.avatar) : user.avatar;
  const bio = body.bio !== undefined ? cleanBio(body.bio) : (user.bio || "");
  await env.DB.prepare("UPDATE users SET nickname = ?, avatar = ?, bio = ? WHERE id = ?")
    .bind(nickname, avatar, bio, user.id)
    .run();
  return json({ user: publicUser({ ...user, nickname, avatar, bio }) });
}

// 隐私牌友榜：仅返回当前登录者本人 + 与本人同桌对局过的牌友（不公开全站陌生人）
export async function handleLeaderboard(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: "请先登录后查看你与牌友的榜单" }, 401);

  const rows = await env.DB.prepare(
    `SELECT u.id, u.nickname, u.avatar, u.bio, u.score, u.games, u.wins, u.best_fan
     FROM users u
     WHERE u.id = ?
        OR u.id IN (
          SELECT DISTINCT mp2.user_id
          FROM match_players mp1
          JOIN match_players mp2 ON mp2.match_id = mp1.match_id
          WHERE mp1.user_id = ?
        )
     ORDER BY u.score DESC, u.wins DESC, u.games ASC
     LIMIT 50`
  )
    .bind(user.id, user.id)
    .all();

  return json({
    scope: "friends",
    list: (rows.results || []).map((r) => ({
      isMe: r.id === user.id,
      nickname: r.nickname,
      avatar: r.avatar,
      bio: r.bio || "",
      score: r.score,
      games: r.games,
      wins: r.wins,
      bestFan: r.best_fan,
    })),
  });
}

export async function handleRecordSolo(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: "请先登录" }, 401);
  const body = await readJson(request);
  if (!body) return json({ error: "请求格式错误" }, 400);

  const delta = Math.max(-200, Math.min(600, Math.trunc(Number(body.delta) || 0)));
  const won = body.won ? 1 : 0;
  const fan = Math.max(0, Math.min(6, Math.trunc(Number(body.fan) || 0)));
  const fanName = String(body.fanName || "").slice(0, 40);
  const grade = body.grade && ["S", "A", "B", "C"].includes(body.grade) ? body.grade : null;
  const roundNo = Math.max(1, Math.trunc(Number(body.roundNo) || 1));
  const playersSummary = Array.isArray(body.players) ? body.players.slice(0, 4) : [];

  const matchId = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO matches (id, mode, room_code, round_no, players_json, created_at) VALUES (?, 'solo', NULL, ?, ?, ?)"
    ).bind(matchId, roundNo, JSON.stringify(playersSummary), now),
    env.DB.prepare(
      "INSERT INTO match_players (match_id, user_id, delta, won, fan, fan_name, grade, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(matchId, user.id, delta, won, fan, fanName, grade, now),
    env.DB.prepare(
      `UPDATE users
       SET score = score + ?, games = games + 1, wins = wins + ?, best_fan = MAX(best_fan, ?)
       WHERE id = ?`
    ).bind(delta, won, won ? fan : 0, user.id),
  ]);
  const updated = await env.DB.prepare(
    "SELECT id, username, nickname, avatar, bio, score, games, wins, best_fan FROM users WHERE id = ?"
  )
    .bind(user.id)
    .first();
  return json({ ok: true, user: publicUser(updated) });
}
