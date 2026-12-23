/* 管理员后台 API：严格校验已登录 + is_admin = 1（零硬编码密码/后门） */
import { DEFAULT_SCORE, getSessionUser, json } from "./auth.js";

async function requireAdmin(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return { error: json({ error: "请先登录管理员账号" }, 401) };
  if (!user.is_admin) return { error: json({ error: "无权访问管理后台" }, 403) };
  return { user };
}

export async function handleAdminOverview(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const dayStart = Date.now() - 24 * 60 * 60 * 1000;
  const stats = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM users) AS total_users,
       (SELECT COUNT(*) FROM users WHERE created_at >= ?) AS new_users_24h,
       (SELECT COUNT(*) FROM matches) AS total_matches,
       (SELECT COUNT(*) FROM matches WHERE mode = 'solo') AS solo_matches,
       (SELECT COUNT(*) FROM matches WHERE mode = 'room') AS room_matches,
       (SELECT COUNT(*) FROM matches WHERE created_at >= ?) AS matches_24h,
       (SELECT COUNT(*) FROM sessions WHERE expires_at >= ?) AS active_sessions`
  )
    .bind(dayStart, dayStart, Date.now())
    .first();

  return json({
    me: { username: auth.user.username, nickname: auth.user.nickname },
    defaultScore: DEFAULT_SCORE,
    stats: {
      totalUsers: stats?.total_users || 0,
      newUsers24h: stats?.new_users_24h || 0,
      totalMatches: stats?.total_matches || 0,
      soloMatches: stats?.solo_matches || 0,
      roomMatches: stats?.room_matches || 0,
      matches24h: stats?.matches_24h || 0,
      activeSessions: stats?.active_sessions || 0,
    },
  });
}

export async function handleAdminUsers(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const q = new URL(request.url).searchParams.get("q")?.trim() || "";
  const now = Date.now();
  let rows;
  if (q) {
    const like = `%${q.slice(0, 32)}%`;
    rows = await env.DB.prepare(
      `SELECT u.id, u.username, u.nickname, u.bio, u.score, u.games, u.wins, u.best_fan, u.is_admin, u.created_at,
              u.last_login_ip, u.last_login_device, u.last_login_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at >= ?) AS active_sessions
       FROM users u
       WHERE u.username LIKE ? OR u.nickname LIKE ? OR u.last_login_ip LIKE ?
       ORDER BY u.created_at DESC
       LIMIT 100`
    )
      .bind(now, like, like, like)
      .all();
  } else {
    rows = await env.DB.prepare(
      `SELECT u.id, u.username, u.nickname, u.bio, u.score, u.games, u.wins, u.best_fan, u.is_admin, u.created_at,
              u.last_login_ip, u.last_login_device, u.last_login_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at >= ?) AS active_sessions
       FROM users u
       ORDER BY u.created_at DESC
       LIMIT 100`
    )
      .bind(now)
      .all();
  }

  return json({
    list: (rows.results || []).map((r) => ({
      id: r.id,
      username: r.username,
      nickname: r.nickname,
      bio: r.bio || "",
      score: r.score,
      games: r.games,
      wins: r.wins,
      bestFan: r.best_fan,
      isAdmin: !!r.is_admin,
      activeSessions: r.active_sessions || 0,
      lastLoginIp: r.last_login_ip || "",
      lastLoginDevice: r.last_login_device || "",
      lastLoginAt: r.last_login_at || 0,
      createdAt: r.created_at,
    })),
  });
}

export async function handleAdminLogins(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const q = new URL(request.url).searchParams.get("q")?.trim() || "";
  let rows;
  if (q) {
    const like = `%${q.slice(0, 48)}%`;
    rows = await env.DB.prepare(
      `SELECT l.id, l.user_id, l.action, l.ip, l.device, l.user_agent, l.created_at,
              u.username, u.nickname, u.is_admin
       FROM login_logs l
       JOIN users u ON u.id = l.user_id
       WHERE u.username LIKE ? OR u.nickname LIKE ? OR l.ip LIKE ? OR l.device LIKE ?
       ORDER BY l.created_at DESC
       LIMIT 100`
    )
      .bind(like, like, like, like)
      .all();
  } else {
    rows = await env.DB.prepare(
      `SELECT l.id, l.user_id, l.action, l.ip, l.device, l.user_agent, l.created_at,
              u.username, u.nickname, u.is_admin
       FROM login_logs l
       JOIN users u ON u.id = l.user_id
       ORDER BY l.created_at DESC
       LIMIT 100`
    ).all();
  }

  return json({
    list: (rows.results || []).map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      nickname: r.nickname,
      isAdmin: !!r.is_admin,
      action: r.action,
      ip: r.ip || "",
      device: r.device || "未知设备",
      userAgent: r.user_agent || "",
      createdAt: r.created_at,
    })),
  });
}

export async function handleAdminSetScore(request, env, targetId) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body = null;
  try { body = await request.json(); } catch {}
  if (!body) return json({ error: "请求格式错误" }, 400);

  const nextScore = body.reset
    ? DEFAULT_SCORE
    : Math.max(-100000, Math.min(1000000, Math.trunc(Number(body.score))));
  if (!Number.isFinite(nextScore)) return json({ error: "积分数值无效" }, 400);

  const res = await env.DB.prepare("UPDATE users SET score = ? WHERE id = ?")
    .bind(nextScore, targetId)
    .run();
  if (!res?.meta?.changes) return json({ error: "用户不存在" }, 404);

  console.log(JSON.stringify({ level: "info", event: "admin_set_score", admin: auth.user.id, target: targetId, score: nextScore }));
  return json({ ok: true, id: targetId, score: nextScore });
}

export async function handleAdminRevokeSessions(request, env, targetId) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const res = await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
  console.log(JSON.stringify({ level: "info", event: "admin_revoke_sessions", admin: auth.user.id, target: targetId, revoked: res?.meta?.changes || 0 }));
  return json({ ok: true, revoked: res?.meta?.changes || 0 });
}

export async function handleAdminDeleteUser(request, env, targetId) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  if (targetId === auth.user.id) {
    return json({ error: "不能删除当前正在登录的管理员账号" }, 400);
  }
  const target = await env.DB.prepare("SELECT id, username, is_admin FROM users WHERE id = ?")
    .bind(targetId)
    .first();
  if (!target) return json({ error: "用户不存在" }, 404);
  if (target.is_admin) {
    return json({ error: "为防误删，不能直接删除管理员账号" }, 400);
  }

  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId),
    env.DB.prepare("DELETE FROM login_logs WHERE user_id = ?").bind(targetId),
    env.DB.prepare("DELETE FROM match_players WHERE user_id = ?").bind(targetId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(targetId),
    env.DB.prepare("DELETE FROM matches WHERE id NOT IN (SELECT DISTINCT match_id FROM match_players)"),
  ]);

  console.log(JSON.stringify({ level: "info", event: "admin_delete_user", admin: auth.user.id, target: targetId }));
  return json({ ok: true, id: targetId });
}

export async function handleAdminMatches(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const rows = await env.DB.prepare(
    `SELECT id, mode, room_code, round_no, players_json, created_at
     FROM matches
     ORDER BY created_at DESC
     LIMIT 50`
  ).all();

  return json({
    list: (rows.results || []).map((r) => {
      let players = [];
      try { players = JSON.parse(r.players_json || "[]"); } catch {}
      return {
        id: r.id,
        mode: r.mode,
        roomCode: r.room_code,
        roundNo: r.round_no,
        players,
        createdAt: r.created_at,
      };
    }),
  });
}

export async function handleAdminRoomInfo(request, env, ctx, code) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const ns = ctx && ctx.exports && ctx.exports.MahjongRoom ? ctx.exports.MahjongRoom : env.ROOMS;
  const stub = ns.getByName(code);
  const res = await stub.fetch(new Request(`https://room.internal/info?code=${code}`));
  return new Response(res.body, {
    status: res.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
