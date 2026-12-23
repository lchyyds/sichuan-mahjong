/* Cloudflare Worker 主入口：认证 API + 排行榜 + 战绩 + Durable Objects 好友房 WebSocket + 静态资源 */
import {
  getSessionUser,
  handleLeaderboard,
  handleLogin,
  handleLogout,
  handleMe,
  handleRecordSolo,
  handleRegister,
  handleUpdateProfile,
  json,
} from "./auth.js";
import {
  handleAdminDeleteUser,
  handleAdminLogins,
  handleAdminMatches,
  handleAdminOverview,
  handleAdminRevokeSessions,
  handleAdminRoomInfo,
  handleAdminSetScore,
  handleAdminUsers,
} from "./admin.js";
import { MahjongRoom } from "./room.js";

export { MahjongRoom };

function randomRoomCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1000 + (arr[0] % 9000));
}

const DEFAULT_STUN = [
  { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443"] },
];
const TURN_TTL_SEC = 14400; // 4h short-lived credentials
let turnCookie; // Warm-isolate cookie for k1 TURN keys (key-scoped, not user-scoped)

export async function handleTurn(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: "请先登录后再使用语音" }, 401);

  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    return new Response(JSON.stringify({ iceServers: DEFAULT_STUN, turn: false }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  try {
    const headers = {
      Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
      "Content-Type": "application/json",
    };
    if (turnCookie) headers.Cookie = turnCookie;

    const resp = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          ttl: TURN_TTL_SEC,
          customIdentifier: `u_${String(user.id).slice(0, 48)}`,
        }),
      }
    );

    if (!resp.ok) {
      turnCookie = undefined;
      console.log(JSON.stringify({ level: "error", event: "turn_cred_failed", status: resp.status }));
      return new Response(JSON.stringify({ iceServers: DEFAULT_STUN, turn: false, fallback: true }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    const setCookie = resp.headers.get("Set-Cookie");
    if (setCookie) turnCookie = setCookie.split(";")[0];

    const data = await resp.json();
    if (!data || !Array.isArray(data.iceServers) || !data.iceServers.length) {
      console.log(JSON.stringify({ level: "error", event: "turn_cred_empty" }));
      return new Response(JSON.stringify({ iceServers: DEFAULT_STUN, turn: false, fallback: true }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    return new Response(
      JSON.stringify({ iceServers: data.iceServers, turn: true, ttl: TURN_TTL_SEC }),
      {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      }
    );
  } catch (err) {
    turnCookie = undefined;
    console.log(JSON.stringify({ level: "error", event: "turn_cred_error", err: String(err && err.message ? err.message : err) }));
    return new Response(JSON.stringify({ iceServers: DEFAULT_STUN, turn: false, fallback: true }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}

function getRoomNamespace(env, ctx) {
  // Use ctx.exports.MahjongRoom when running under cf (preview-isolated), or env.ROOMS if bound
  if (ctx && ctx.exports && ctx.exports.MahjongRoom) return ctx.exports.MahjongRoom;
  return env.ROOMS;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    try {
      // ===== Health =====
      if (pathname === "/api/health") {
        return json({ ok: true, ts: Date.now() });
      }

      // ===== Global Online Presence Count (anonymous, zero D1 writes) =====
      if (pathname === "/api/online" || pathname === "/api/online/leave") {
        const ns = getRoomNamespace(env, ctx);
        const stub = ns.getByName("__presence__");
        const cid = url.searchParams.get("cid") || "";
        const leave = pathname.endsWith("/leave") || url.searchParams.get("leave") === "1";
        const q = new URLSearchParams();
        if (cid) q.set("cid", cid);
        if (leave) q.set("leave", "1");
        const res = await stub.fetch(new Request(`https://presence.internal/presence?${q.toString()}`));
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
      }

      // ===== Auth API =====
      if (pathname === "/api/auth/register" && method === "POST") {
        return await handleRegister(request, env);
      }
      if (pathname === "/api/auth/login" && method === "POST") {
        return await handleLogin(request, env);
      }
      if (pathname === "/api/auth/logout" && method === "POST") {
        return await handleLogout(request, env);
      }
      if (pathname === "/api/auth/me" && method === "GET") {
        return await handleMe(request, env);
      }
      if (pathname === "/api/profile" && method === "POST") {
        return await handleUpdateProfile(request, env);
      }
      if (pathname === "/api/leaderboard" && method === "GET") {
        return await handleLeaderboard(request, env);
      }
      // ===== Admin API (requires logged-in user with is_admin = 1) =====
      if (pathname === "/api/admin/overview" && method === "GET") {
        return await handleAdminOverview(request, env);
      }
      if (pathname === "/api/admin/users" && method === "GET") {
        return await handleAdminUsers(request, env);
      }
      if (pathname === "/api/admin/logins" && method === "GET") {
        return await handleAdminLogins(request, env);
      }
      if (pathname === "/api/admin/matches" && method === "GET") {
        return await handleAdminMatches(request, env);
      }
      const adminScoreMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/score$/);
      if (adminScoreMatch && method === "POST") {
        return await handleAdminSetScore(request, env, decodeURIComponent(adminScoreMatch[1]));
      }
      const adminRevokeMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/revoke$/);
      if (adminRevokeMatch && method === "POST") {
        return await handleAdminRevokeSessions(request, env, decodeURIComponent(adminRevokeMatch[1]));
      }
      const adminDelMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/delete$/);
      if (adminDelMatch && method === "POST") {
        return await handleAdminDeleteUser(request, env, decodeURIComponent(adminDelMatch[1]));
      }
      const adminDelRestMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (adminDelRestMatch && method === "DELETE") {
        return await handleAdminDeleteUser(request, env, decodeURIComponent(adminDelRestMatch[1]));
      }
      const adminRoomMatch = pathname.match(/^\/api\/admin\/rooms\/(\d{4})$/);
      if (adminRoomMatch && method === "GET") {
        return await handleAdminRoomInfo(request, env, ctx, adminRoomMatch[1]);
      }
      if (pathname === "/api/solo/record" && method === "POST") {
        return await handleRecordSolo(request, env);
      }
      if (pathname === "/api/turn" && method === "GET") {
        return await handleTurn(request, env);
      }

      // ===== Online Room API =====
      if (pathname === "/api/rooms" && method === "POST") {
        const user = await getSessionUser(env, request);
        if (!user) return json({ error: "请先登录后再创建好友房" }, 401);
        const ns = getRoomNamespace(env, ctx);
        // Try a few random 4-digit codes to avoid colliding with an active room
        for (let tries = 0; tries < 6; tries++) {
          const code = randomRoomCode();
          const stub = ns.getByName(code);
          const info = await stub.fetch(new Request(`https://room.internal/info?code=${code}`)).then((r) => r.json());
          if (info.humans === 0 || info.phase === "lobby") {
            return json({ code });
          }
        }
        return json({ code: randomRoomCode() });
      }

      const roomInfoMatch = pathname.match(/^\/api\/rooms\/(\d{4})$/);
      if (roomInfoMatch && method === "GET") {
        const code = roomInfoMatch[1];
        const ns = getRoomNamespace(env, ctx);
        const stub = ns.getByName(code);
        const res = await stub.fetch(new Request(`https://room.internal/info?code=${code}`));
        return new Response(res.body, {
          status: res.status,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
      }

      // ===== WebSocket Upgrade for Friend Room =====
      const wsMatch = pathname.match(/^\/ws\/room\/(\d{4})$/);
      if (wsMatch) {
        const user = await getSessionUser(env, request);
        if (!user) return new Response("请先登录", { status: 401 });
        const code = wsMatch[1];
        const ns = getRoomNamespace(env, ctx);
        const stub = ns.getByName(code);
        const fwdHeaders = new Headers(request.headers);
        fwdHeaders.set("x-user-id", user.id);
        fwdHeaders.set("x-user-nick", encodeURIComponent(user.nickname));
        if (user.avatar && user.avatar.startsWith("assets/")) {
          // Preset avatars are tiny: forward full profile to skip duplicate D1 read inside DO
          fwdHeaders.set("x-user-avatar", user.avatar);
          fwdHeaders.set("x-user-bio", encodeURIComponent(user.bio || ""));
          fwdHeaders.set("x-profile-complete", "1");
        } else {
          fwdHeaders.set("x-user-avatar", "assets/avatar_player.jpg");
        }
        const fwdReq = new Request(`https://room.internal/ws?code=${code}`, {
          method: "GET",
          headers: fwdHeaders,
        });
        return await stub.fetch(fwdReq);
      }

      // ===== Static Assets =====
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }
      return new Response("Not Found", { status: 404 });
    } catch (err) {
      console.log(JSON.stringify({ level: "error", path: pathname, err: String(err && err.stack ? err.stack : err) }));
      return json({ error: "服务暂时出错，请稍后再试" }, 500);
    }
  },
};
