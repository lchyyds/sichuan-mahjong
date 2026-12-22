/* Durable Object：权威四川麻将血战到底联机房（SQLite 持久化 + WebSocket Hibernation + Alarm 驱动 AI/超时） */
import { DurableObject } from "cloudflare:workers";
import MJ from "./mj-core.js";

const suit = (t) => (t / 9) | 0;
const AI_NAMES = ["川妹子", "茶馆老王", "熊猫团团", "雀神阿福"];
const AI_AVATARS = [
  "assets/avatar_girl.jpg",
  "assets/avatar_uncle.jpg",
  "assets/avatar_panda.jpg",
  "assets/avatar_player.jpg",
];
const AI_PITCHES = [1.45, 0.65, 1.15, 1.0];
const AI_DELAY_MS = 680;
const HUMAN_TIMEOUT_MS = 35_000;
const SWAP_TIMEOUT_MS = 45_000;
const BANTER = {
  peng: ["碰一个！", "好牌，先碰起！", "稳当，碰起走！"],
  gang: ["刮风下雨咯！", "巴适得板，杠起！", "承让承让，给钱哟！"],
  hu: ["安逸，胡咯！", "不好意思，接炮！", "稳稳落袋~"],
  zimo: ["自摸！巴适惨咯！", "手气爆棚！", "给钱给钱~"],
  dealIn: ["哎呀，点炮咯！", "莫笑我嘛！", "下把扳回来！"],
};

function secureShuffle(arr) {
  const rnd = new Uint32Array(arr.length);
  crypto.getRandomValues(rnd);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rnd[i] % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function randomInt(max) {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return b[0] % max;
}

function sortHand(hand, que) {
  hand.sort((a, b) => {
    const qa = suit(a) === que ? 1 : 0;
    const qb = suit(b) === que ? 1 : 0;
    return qa - qb || a - b;
  });
}

function removeTiles(hand, tile, count) {
  for (let k = 0; k < count; k++) {
    const i = hand.indexOf(tile);
    if (i >= 0) hand.splice(i, 1);
  }
}

function hasAllTiles(hand, tiles) {
  const c = new Int8Array(27);
  for (const t of hand) c[t]++;
  for (const t of tiles) {
    if (!Number.isInteger(t) || t < 0 || t >= 27) return false;
    c[t]--;
    if (c[t] < 0) return false;
  }
  return true;
}

function defaultSeat(seat) {
  return {
    seat,
    userId: null,
    isAI: true,
    name: AI_NAMES[seat % AI_NAMES.length],
    avatar: AI_AVATARS[seat % AI_AVATARS.length],
    pitch: AI_PITCHES[seat % AI_PITCHES.length],
    level: 3, // 默认雀神补位
    score: 1000,
    auto: false,
    online: true,
    hand: [],
    melds: [],
    river: [],
    history: [],
    que: -1,
    won: null,
    drawn: null,
    passHu: false,
    delta: 0,
    newTiles: [],
    draws: 0,
    endInfo: null,
  };
}

function emptyRoom(code) {
  return {
    code,
    hostId: null,
    cfg: { swap3: true, zimoJiaDi: true, cap: 4, allowHint: true },
    phase: "lobby", // lobby | swap | dingque | play | end
    subPhase: null, // self | respond | qiangGang
    roundNo: 0,
    savedRound: 0,
    pendingSeq: 0,
    dealer: 0,
    turn: 0,
    wall: [],
    publicExtra: new Array(27).fill(0),
    lastDiscard: null,
    anyCall: false,
    afterKong: false,
    winOrder: 0,
    firstWinner: null,
    ledger: [],
    swapPicks: {}, // seat -> [t1,t2,t3]
    quePicks: {},  // seat -> 0|1|2
    pendingResp: null, // { tile, from, afterKong, qiangGang, firstDiscard, order, opts: {seat: {...}}, decisions: {seat: act} }
    pendingSelf: null, // { seat, canZimo, gangs, discardable, drawn }
    logs: [],
    chats: [],
    seq: 0,
    deadline: 0,
    summary: null,
    players: [defaultSeat(0), defaultSeat(1), defaultSeat(2), defaultSeat(3)],
    createdAt: Date.now(),
  };
}

export class MahjongRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.presence = new Map(); // clientId -> lastSeenMs (only used by reserved "__presence__" instance)
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS room_state (key TEXT PRIMARY KEY, val TEXT NOT NULL)"
      );
      const row = this.ctx.storage.sql
        .exec("SELECT val FROM room_state WHERE key = 'state'")
        .toArray()[0];
      if (row) {
        try {
          this.room = JSON.parse(row.val);
        } catch {
          this.room = null;
        }
      }
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    });
  }

  save() {
    this.room.seq = (this.room.seq || 0) + 1;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO room_state (key, val) VALUES ('state', ?)",
      JSON.stringify(this.room)
    );
  }

  addLog(text) {
    this.room.logs.unshift(text);
    if (this.room.logs.length > 60) this.room.logs.length = 60;
  }

  activePlayers() {
    return this.room.players.filter((p) => !p.won);
  }

  nextActive(s) {
    for (let k = 1; k <= 3; k++) {
      const q = (s + k) % 4;
      if (!this.room.players[q].won) return q;
    }
    return s;
  }

  onlineUserIds() {
    const set = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      if (att && att.userId) set.add(att.userId);
    }
    return set;
  }

  syncOnlineFlags() {
    const on = this.onlineUserIds();
    const now = Date.now();
    for (const p of this.room.players) {
      if (p.isAI) {
        p.online = true;
        delete p.offlineAt;
      } else {
        const isOn = on.has(p.userId);
        if (!isOn && !p.offlineAt) p.offlineAt = now;
        if (isOn) delete p.offlineAt;
        p.online = isOn;
      }
    }
  }

  // 在未开局的大厅等待阶段，自动清走已离线超过 10 秒（或无时间戳的遗留离线）幽灵座位，避免显示假人数
  pruneStaleLobbySeats(force = false) {
    const r = this.room;
    if (!r || r.phase !== "lobby") return false;
    const now = Date.now();
    let changed = false;
    for (const p of r.players) {
      if (p.isAI || p.online) continue;
      if (force || !p.offlineAt || now - p.offlineAt >= 10_000) {
        const oldName = p.name;
        const oldId = p.userId;
        const score = p.score;
        Object.assign(p, defaultSeat(p.seat), { score });
        if (r.hostId === oldId) {
          const next = r.players.find((x) => !x.isAI && x.online) || r.players.find((x) => !x.isAI);
          r.hostId = next ? next.userId : null;
        }
        this.addLog(`${oldName} 离线超时，已自动释放座位`);
        changed = true;
      }
    }
    if (changed) this.save();
    return changed;
  }

  emitEvent(ev) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify({ type: "event", event: ev }));
      } catch {
        // closed socket
      }
    }
  }

  sayBanter(seat, key, prob = 0.7) {
    if (Math.random() > prob) return;
    const arr = BANTER[key];
    if (!arr || !arr.length) return;
    this.emitEvent({ kind: "chat", seat, text: arr[randomInt(arr.length)] });
  }

  broadcast() {
    this.syncOnlineFlags();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      if (!att || !att.userId) continue;
      try {
        ws.send(JSON.stringify({ type: "state", state: this.buildViewFor(att.userId) }));
      } catch {
        // closed socket
      }
    }
  }

  buildViewFor(userId) {
    const r = this.room;
    const mySeat = r.players.findIndex((p) => p.userId === userId);
    const revealAll = r.phase === "end";
    const players = r.players.map((p) => {
      const isMe = p.seat === mySeat;
      const showHand = isMe || revealAll;
      return {
        seat: p.seat,
        userId: p.userId,
        isAI: p.isAI,
        name: p.name,
        avatar: p.avatar,
        pitch: p.pitch,
        level: p.level,
        score: p.score,
        auto: p.auto,
        online: p.online,
        micOn: !!p.micOn,
        bio: p.bio || "",
        hand: showHand ? p.hand.slice() : [],
        handCount: p.hand.length,
        drawn: isMe ? p.drawn : null,
        hasDrawn: p.drawn !== null && p.hand.length % 3 === 2,
        melds: p.melds.map((m) => ({
          type: m.type,
          sub: m.sub,
          from: m.from,
          tile: m.type === "gang" && m.sub === "an" && !showHand ? -1 : m.tile,
        })),
        river: p.river.slice(),
        history: p.history.slice(),
        que: p.que,
        won: p.won,
        passHu: p.passHu,
        delta: p.delta,
        newTiles: isMe ? p.newTiles.slice() : [],
        draws: p.draws,
        endInfo: p.endInfo,
      };
    });

    // Build viewer-specific pending prompt
    let pending = null;
    if (mySeat >= 0) {
      const me = r.players[mySeat];
      if (r.phase === "swap" && !r.swapPicks[mySeat]) {
        pending = { kind: "swap3", data: {}, pid: `swap-${r.roundNo}-${mySeat}` };
      } else if (r.phase === "dingque" && r.quePicks[mySeat] === undefined) {
        pending = { kind: "dingque", data: {}, pid: `que-${r.roundNo}-${mySeat}` };
      } else if (r.phase === "play" && r.subPhase === "self" && r.pendingSelf && r.pendingSelf.seat === mySeat && !me.won) {
        pending = { kind: "self", data: r.pendingSelf, pid: `self-${r.pendingSelf.pid || r.pendingSeq}` };
      } else if (
        r.phase === "play" &&
        (r.subPhase === "respond" || r.subPhase === "qiangGang") &&
        r.pendingResp &&
        r.pendingResp.opts[mySeat] &&
        !r.pendingResp.decisions[mySeat]
      ) {
        pending = {
          kind: "respond",
          pid: `resp-${r.pendingResp.pid || r.pendingSeq}`,
          data: {
            tile: r.pendingResp.tile,
            from: r.pendingResp.from,
            opts: r.pendingResp.opts[mySeat],
            afterKong: r.pendingResp.afterKong,
            qiangGang: r.pendingResp.qiangGang,
            firstDiscard: r.pendingResp.firstDiscard,
          },
        };
      }
    }

    return {
      code: r.code,
      hostId: r.hostId,
      isHost: r.hostId === userId,
      mySeat,
      cfg: r.cfg,
      phase: r.phase,
      subPhase: r.subPhase,
      roundNo: r.roundNo,
      dealer: r.dealer,
      turn: r.turn,
      wallCount: r.wall.length,
      publicExtra: r.publicExtra.slice(),
      lastDiscard: r.lastDiscard,
      afterKong: r.afterKong,
      deadline: r.deadline,
      logs: r.logs.slice(0, 40),
      chats: Array.isArray(r.chats) ? r.chats.slice(-30) : [],
      seq: r.seq,
      players,
      pending,
      summary: revealAll ? r.summary : null,
      swapDone: r.phase === "swap" ? Object.keys(r.swapPicks).map(Number) : [],
      queDone: r.phase === "dingque" ? Object.keys(r.quePicks).map(Number) : [],
    };
  }

  // ===== Rule helpers (using MJ core) =====
  gameProxy() {
    // Provides the exact minimal shape expected by MJ.AI / MJ.unseenFor / MJ.tenpaiProb / MJ.danger
    return {
      cfg: this.room.cfg,
      wall: this.room.wall,
      publicExtra: this.room.publicExtra,
      players: this.room.players,
    };
  }

  selfOptions(p, drawn) {
    const c = MJ.counts(p.hand);
    const ex = p.melds.length;
    const tianhu = p.seat === this.room.dealer && p.history.length === 0 && !this.room.anyCall;
    const canZimo = (drawn !== null || tianhu) && MJ.isWin(c, p.que, ex);
    const gangs = [];
    if (this.room.wall.length > 0) {
      for (let t = 0; t < 27; t++) {
        if (c[t] === 4 && suit(t) !== p.que) gangs.push({ type: "angang", tile: t });
      }
      for (const m of p.melds) {
        if (m.type === "peng" && c[m.tile] >= 1) gangs.push({ type: "bagang", tile: m.tile });
      }
    }
    const must = MJ.hasQue(c, p.que);
    const discardable = [];
    for (let t = 0; t < 27; t++) if (c[t] && (!must || suit(t) === p.que)) discardable.push(t);
    return { seat: p.seat, canZimo, gangs, discardable, drawn };
  }

  selfCtx(p) {
    const r = this.room;
    return {
      zimo: true,
      gangHua: r.afterKong,
      haidi: r.wall.length === 0,
      tianhu: p.seat === r.dealer && p.history.length === 0 && !r.anyCall && p.draws === 0,
      dihu: p.seat !== r.dealer && p.history.length === 0 && !r.anyCall && p.draws === 1,
    };
  }

  ronCtx(data) {
    return {
      zimo: false,
      gangPao: !!data.afterKong,
      haidi: this.room.wall.length === 0,
      qiangGang: !!data.qiangGang,
      dihu: !!data.firstDiscard,
    };
  }

  canHu(q, tile) {
    if (q.won || q.passHu) return false;
    const c = MJ.counts(q.hand);
    c[tile]++;
    return MJ.isWin(c, q.que, q.melds.length);
  }

  payMany(list) {
    const net = [0, 0, 0, 0];
    for (const e of list) {
      const f = this.room.players[e.from];
      const to = this.room.players[e.to];
      f.delta -= e.amt;
      to.delta += e.amt;
      f.score -= e.amt;
      to.score += e.amt;
      net[e.from] -= e.amt;
      net[e.to] += e.amt;
      this.room.ledger.push(e);
    }
    if (list.length) this.emitEvent({ kind: "pay", net });
  }

  markWin(w, info) {
    w.won = Object.assign({ order: ++this.room.winOrder }, info);
    if (this.room.firstWinner === null) {
      this.room.firstWinner = info.type === "ron" && info.multi ? info.from : w.seat;
    }
  }

  async scheduleAlarm(ms) {
    this.room.deadline = Date.now() + ms;
    this.save();
    await this.ctx.storage.setAlarm(this.room.deadline);
  }

  // ===== Round lifecycle =====
  resetPlayerForRound(p) {
    Object.assign(p, {
      hand: [],
      melds: [],
      river: [],
      history: [],
      que: -1,
      won: null,
      drawn: null,
      passHu: false,
      delta: 0,
      newTiles: [],
      draws: 0,
      endInfo: null,
    });
  }

  async startRound() {
    const r = this.room;
    r.roundNo++;
    r.players.forEach((p) => this.resetPlayerForRound(p));
    r.ledger = [];
    r.publicExtra = new Array(27).fill(0);
    r.lastDiscard = null;
    r.anyCall = false;
    r.afterKong = false;
    r.winOrder = 0;
    r.firstWinner = null;
    r.turn = r.dealer;
    r.swapPicks = {};
    r.quePicks = {};
    r.pendingResp = null;
    r.pendingSelf = null;
    r.summary = null;

    const wall = [];
    for (let t = 0; t < 27; t++) for (let k = 0; k < 4; k++) wall.push(t);
    secureShuffle(wall);
    r.wall = wall;

    for (let k = 0; k < 4; k++) {
      const p = r.players[(r.dealer + k) % 4];
      p.hand.push(...r.wall.splice(0, 13));
      sortHand(p.hand, -1);
    }
    const d = r.players[r.dealer];
    d.drawn = r.wall.shift();
    d.hand.push(d.drawn);
    sortHand(d.hand, -1);

    this.addLog(`—— 第 ${r.roundNo} 局开始，${r.players[r.dealer].name} 坐庄 ——`);
    this.emitEvent({ kind: "dice" });

    if (r.cfg.swap3) {
      r.phase = "swap";
      r.subPhase = null;
      const gp = this.gameProxy();
      for (const p of r.players) {
        if (p.isAI) r.swapPicks[p.seat] = MJ.AI.chooseSwap(gp, p.seat, p.level);
      }
      await this.checkSwapComplete();
    } else {
      await this.enterDingque();
    }
    this.broadcast();
  }

  async checkSwapComplete() {
    const r = this.room;
    const allDone = r.players.every((p) => Array.isArray(r.swapPicks[p.seat]) && r.swapPicks[p.seat].length === 3);
    if (!allDone) {
      await this.scheduleAlarm(SWAP_TIMEOUT_MS);
      return;
    }
    const off = 1 + randomInt(3); // 1, 2, or 3
    for (let s = 0; s < 4; s++) {
      for (const t of r.swapPicks[s]) removeTiles(r.players[s].hand, t, 1);
    }
    for (let s = 0; s < 4; s++) {
      const tg = r.players[(s + off) % 4];
      tg.hand.push(...r.swapPicks[s]);
      tg.newTiles = r.swapPicks[s].slice();
    }
    const d = r.players[r.dealer];
    if (d.drawn !== null && !d.hand.includes(d.drawn)) d.drawn = null;
    for (const p of r.players) sortHand(p.hand, -1);
    const label = off === 1 ? "顺时针换牌：给下家" : off === 2 ? "对家换牌" : "逆时针换牌：给上家";
    this.addLog(`换三张完成（${label}）`);
    this.emitEvent({ kind: "banner", text: label });
    await this.enterDingque();
  }

  async enterDingque() {
    const r = this.room;
    r.phase = "dingque";
    r.subPhase = null;
    const gp = this.gameProxy();
    for (const p of r.players) {
      if (p.isAI) r.quePicks[p.seat] = MJ.AI.chooseQue(gp, p.seat, p.level);
    }
    await this.checkQueComplete();
  }

  async checkQueComplete() {
    const r = this.room;
    const allDone = r.players.every((p) => r.quePicks[p.seat] !== undefined);
    if (!allDone) {
      await this.scheduleAlarm(SWAP_TIMEOUT_MS);
      return;
    }
    for (let s = 0; s < 4; s++) {
      r.players[s].que = r.quePicks[s];
      r.players[s].newTiles = [];
      sortHand(r.players[s].hand, r.players[s].que);
    }
    this.addLog("定缺：" + r.players.map((p) => `${p.name}缺${MJ.SUIT[p.que]}`).join("，"));
    r.phase = "play";
    r.afterKong = false;
    await this.beginSelfTurn(r.dealer, false);
  }

  async beginSelfTurn(seat, needDraw) {
    const r = this.room;
    if (this.activePlayers().length <= 1) {
      await this.finishRound();
      return;
    }
    const p = r.players[seat];
    r.turn = seat;
    let drawn = null;
    if (needDraw) {
      if (r.wall.length === 0) {
        await this.finishRound();
        return;
      }
      drawn = r.afterKong ? r.wall.pop() : r.wall.shift();
      p.hand.push(drawn);
      p.drawn = drawn;
      p.passHu = false;
      p.draws++;
      if (!p.isAI) this.emitEvent({ kind: "draw", seat });
    }
    r.subPhase = "self";
    r.pendingResp = null;
    r.pendingSelf = Object.assign({ pid: ++r.pendingSeq }, this.selfOptions(p, drawn));
    const delay = p.isAI || p.auto || !p.online ? AI_DELAY_MS : HUMAN_TIMEOUT_MS;
    await this.scheduleAlarm(delay);
  }

  async applySelfAction(seat, act) {
    const r = this.room;
    const p = r.players[seat];
    const opt = r.pendingSelf;
    if (!opt || opt.seat !== seat) return false;

    if (act.type === "zimo" && opt.canZimo) {
      const c = MJ.counts(p.hand);
      const ctx = this.selfCtx(p);
      const f = MJ.calcFan(c, p.melds, ctx, r.cfg.cap);
      const tile = p.drawn !== null ? p.drawn : p.hand[p.hand.length - 1];
      p.drawn = null;
      const amt = f.value + (r.cfg.zimoJiaDi ? 1 : 0);
      const pays = this.activePlayers()
        .filter((q) => q !== p)
        .map((q) => ({ from: q.seat, to: p.seat, amt, reason: `自摸 ${f.name} ${f.fan}番`, kind: "hu" }));
      this.markWin(p, { type: "zimo", tile, fan: f });
      r.publicExtra[tile]++;
      this.addLog(`🎉 ${p.name} 自摸 ${MJ.name(tile)}：${f.name}（${f.fan}番），每家付 ${amt}`);
      this.emitEvent({ kind: "fx", text: ctx.gangHua ? "杠上花" : "自摸", seat: p.seat, fxKind: "hu", pitch: p.pitch, speak: ctx.gangHua ? "杠上开花" : "自摸" });
      this.sayBanter(p.seat, "zimo", 1);
      this.payMany(pays);
      r.afterKong = false;
      r.pendingSelf = null;
      await this.beginSelfTurn(this.nextActive(seat), true);
      return true;
    }

    if (act.type === "angang") {
      const valid = opt.gangs.find((g) => g.type === "angang" && g.tile === act.tile);
      if (!valid) return false;
      removeTiles(p.hand, act.tile, 4);
      p.melds.push({ type: "gang", sub: "an", tile: act.tile });
      p.drawn = null;
      r.anyCall = true;
      const others = this.activePlayers().filter((q) => q !== p);
      this.addLog(`${p.name} 暗杠（下雨），每家付 2 分`);
      this.emitEvent({ kind: "fx", text: "下雨", seat: p.seat, fxKind: "gang", pitch: p.pitch, speak: "杠", rain: true });
      this.sayBanter(p.seat, "gang", 0.85);
      this.payMany(others.map((q) => ({ from: q.seat, to: p.seat, amt: 2, reason: "下雨(暗杠)", kind: "gang" })));
      r.afterKong = true;
      r.pendingSelf = null;
      await this.beginSelfTurn(seat, true);
      return true;
    }

    if (act.type === "bagang") {
      const valid = opt.gangs.find((g) => g.type === "bagang" && g.tile === act.tile);
      if (!valid) return false;
      const tile = act.tile;
      const order = [1, 2, 3]
        .map((k) => r.players[(p.seat + k) % 4])
        .filter((q) => !q.won && this.canHu(q, tile));
      if (order.length) {
        const optsMap = {};
        const decisions = {};
        const gp = this.gameProxy();
        for (const q of order) {
          optsMap[q.seat] = { hu: true, gang: false, peng: false };
          if (q.isAI || q.auto || !q.online) {
            decisions[q.seat] = MJ.AI.decideResponse(gp, q.seat, tile, optsMap[q.seat], q.level);
          }
        }
        r.subPhase = "qiangGang";
        r.pendingSelf = null;
        r.pendingResp = {
          pid: ++r.pendingSeq,
          tile,
          from: seat,
          afterKong: false,
          qiangGang: true,
          firstDiscard: false,
          order: order.map((q) => q.seat),
          opts: optsMap,
          decisions,
        };
        await this.resolveResponsesIfReady(true);
        return true;
      }
      await this.completeBaGang(seat, tile);
      return true;
    }

    if (act.type === "discard") {
      const tile = opt.discardable.includes(act.tile) ? act.tile : null;
      if (tile === null) return false;
      removeTiles(p.hand, tile, 1);
      p.drawn = null;
      p.passHu = false;
      p.river.push(tile);
      p.history.push(tile);
      sortHand(p.hand, p.que);
      r.lastDiscard = { seat: p.seat, tile };
      const firstDiscard = p.seat === r.dealer && p.history.length === 1 && !r.anyCall;
      const afterKong = r.afterKong;
      r.afterKong = false;
      r.pendingSelf = null;
      this.emitEvent({ kind: "discard", seat: p.seat, tile, pitch: p.pitch });

      const order = [1, 2, 3].map((k) => r.players[(p.seat + k) % 4]).filter((q) => !q.won);
      const optsMap = {};
      const decisions = {};
      const respOrder = [];
      const gp = this.gameProxy();
      for (const q of order) {
        const n = q.hand.filter((t) => t === tile).length;
        const o = {
          hu: this.canHu(q, tile),
          gang: r.wall.length > 0 && suit(tile) !== q.que && n >= 3,
          peng: r.wall.length > 0 && suit(tile) !== q.que && n >= 2,
        };
        if (!o.hu && !o.gang && !o.peng) continue;
        respOrder.push(q.seat);
        optsMap[q.seat] = o;
        if (q.isAI || q.auto || !q.online) {
          decisions[q.seat] = MJ.AI.decideResponse(gp, q.seat, tile, o, q.level);
        }
      }
      if (!respOrder.length) {
        await this.beginSelfTurn(this.nextActive(seat), true);
        return true;
      }
      r.subPhase = "respond";
      r.pendingResp = {
        pid: ++r.pendingSeq,
        tile,
        from: seat,
        afterKong,
        qiangGang: false,
        firstDiscard,
        order: respOrder,
        opts: optsMap,
        decisions,
      };
      await this.resolveResponsesIfReady(true);
      return true;
    }
    return false;
  }

  async completeBaGang(seat, tile) {
    const r = this.room;
    const p = r.players[seat];
    removeTiles(p.hand, tile, 1);
    const m = p.melds.find((x) => x.type === "peng" && x.tile === tile);
    if (m) {
      m.type = "gang";
      m.sub = "ba";
    }
    p.drawn = null;
    const others = this.activePlayers().filter((q) => q !== p);
    this.addLog(`${p.name} 巴杠 ${MJ.name(tile)}（刮风），每家付 1 分`);
    this.emitEvent({ kind: "fx", text: "刮风", seat: p.seat, fxKind: "gang", pitch: p.pitch, speak: "杠", rain: false });
    this.sayBanter(p.seat, "gang", 0.85);
    this.payMany(others.map((q) => ({ from: q.seat, to: p.seat, amt: 1, reason: "刮风(巴杠)", kind: "gang" })));
    r.afterKong = true;
    r.pendingResp = null;
    await this.beginSelfTurn(seat, true);
  }

  async resolveResponsesIfReady(deferIfAllAI = false) {
    const r = this.room;
    const pr = r.pendingResp;
    if (!pr) return;
    // Fast-track Ron: once every hu-eligible player has decided and at least one chose hu, don't wait on peng/gang-only players
    const huSeats = pr.order.filter((s) => pr.opts[s].hu);
    const allHuIn = huSeats.length > 0 && huSeats.every((s) => !!pr.decisions[s]);
    const someoneHu = allHuIn && huSeats.some((s) => pr.decisions[s].type === "hu");
    const allIn = someoneHu || pr.order.every((s) => !!pr.decisions[s]);
    if (!allIn) {
      await this.scheduleAlarm(HUMAN_TIMEOUT_MS);
      return;
    }
    // If all decisions came from AI/offline right after a discard, pause briefly so players see the discard animation first!
    if (deferIfAllAI) {
      await this.scheduleAlarm(620);
      return;
    }
    const from = r.players[pr.from];
    const tile = pr.tile;
    const winners = pr.order
      .map((s) => r.players[s])
      .filter((q) => pr.opts[q.seat].hu && pr.decisions[q.seat] && pr.decisions[q.seat].type === "hu");

    for (const s of pr.order) {
      const q = r.players[s];
      if (pr.opts[s].hu && !winners.includes(q)) {
        q.passHu = true;
      }
    }

    if (winners.length) {
      const multi = winners.length > 1;
      const pays = [];
      for (const w of winners) {
        const c = MJ.counts(w.hand);
        c[tile]++;
        const f = MJ.calcFan(c, w.melds, this.ronCtx(pr), r.cfg.cap);
        w.hand.push(tile);
        this.markWin(w, { type: "ron", tile, from: from.seat, fan: f, multi });
        pays.push({
          from: from.seat,
          to: w.seat,
          amt: f.value,
          reason: `${pr.qiangGang ? "抢杠胡" : "点炮"} ${f.name} ${f.fan}番`,
          kind: "hu",
        });
        this.addLog(`🎉 ${w.name} 胡 ${from.name} 的 ${MJ.name(tile)}：${f.name}（${f.fan}番），${from.name} 付 ${f.value}`);
        this.emitEvent({ kind: "fx", text: pr.qiangGang ? "抢杠" : "胡", seat: w.seat, fxKind: "hu", pitch: w.pitch, speak: multi ? "一炮多响" : "胡了" });
        this.sayBanter(w.seat, "hu", 1);
      }
      this.sayBanter(from.seat, "dealIn", 0.7);
      if (pr.qiangGang) removeTiles(from.hand, tile, 1);
      else from.river.pop();
      r.publicExtra[tile]++;
      r.lastDiscard = null;
      this.payMany(pays);
      r.pendingResp = null;
      r.afterKong = false;
      const lastSeat = winners[winners.length - 1].seat;
      await this.beginSelfTurn(this.nextActive(lastSeat), true);
      return;
    }

    if (pr.qiangGang) {
      await this.completeBaGang(pr.from, tile);
      return;
    }

    for (const s of pr.order) {
      const q = r.players[s];
      const act = pr.decisions[s];
      const o = pr.opts[s];
      if (act.type === "gang" && o.gang) {
        r.anyCall = true;
        removeTiles(q.hand, tile, 3);
        from.river.pop();
        q.melds.push({ type: "gang", sub: "ming", tile, from: from.seat });
        this.addLog(`${q.name} 直杠 ${MJ.name(tile)}（刮风），${from.name} 付 2 分`);
        this.emitEvent({ kind: "fx", text: "刮风", seat: q.seat, fxKind: "gang", pitch: q.pitch, speak: "杠", rain: false });
        this.sayBanter(q.seat, "gang", 0.85);
        this.payMany([{ from: from.seat, to: q.seat, amt: 2, reason: "刮风(直杠)", kind: "gang" }]);
        r.lastDiscard = null;
        r.afterKong = true;
        r.pendingResp = null;
        await this.beginSelfTurn(q.seat, true);
        return;
      }
      if ((act.type === "peng" || act.type === "gang") && o.peng) {
        r.anyCall = true;
        removeTiles(q.hand, tile, 2);
        from.river.pop();
        q.melds.push({ type: "peng", tile, from: from.seat });
        this.addLog(`${q.name} 碰 ${MJ.name(tile)}`);
        this.emitEvent({ kind: "fx", text: "碰", seat: q.seat, fxKind: "peng", pitch: q.pitch, speak: "碰" });
        this.sayBanter(q.seat, "peng", 0.65);
        r.lastDiscard = null;
        r.afterKong = false;
        r.pendingResp = null;
        await this.beginSelfTurn(q.seat, false);
        return;
      }
    }

    r.pendingResp = null;
    await this.beginSelfTurn(this.nextActive(pr.from), true);
  }

  async finishRound() {
    const r = this.room;
    r.phase = "end";
    r.subPhase = null;
    r.pendingSelf = null;
    r.pendingResp = null;
    r.deadline = 0;

    const act = this.activePlayers();
    const cap = r.cfg.cap;
    const pays = [];
    if (act.length >= 2) {
      this.addLog("—— 流局，查花猪 / 查大叫 ——");
      const hz = act.filter((p) => MJ.hasQue(MJ.counts(p.hand), p.que));
      const non = act.filter((p) => !hz.includes(p));
      const capV = Math.pow(2, cap);
      hz.forEach((h) => {
        h.endInfo = "花猪";
        non.forEach((q) => pays.push({ from: h.seat, to: q.seat, amt: capV, reason: "查花猪", kind: "end" }));
      });
      const ting = non.map((p) => ({ p, best: MJ.maxTingValue(MJ.counts(p.hand), p.que, p.melds, cap) }));
      const yes = ting.filter((x) => x.best);
      const no = ting.filter((x) => !x.best);
      yes.forEach((x) => (x.p.endInfo = `听牌(${x.best.name} ${x.best.fan}番)`));
      no.forEach((x) => {
        x.p.endInfo = "未听牌";
        yes.forEach((y) =>
          pays.push({ from: x.p.seat, to: y.p.seat, amt: y.best.value, reason: `查大叫(${y.best.name})`, kind: "end" })
        );
      });
      for (const p of hz.concat(no.map((x) => x.p))) {
        for (const e of r.ledger) {
          if (e.kind === "gang" && e.to === p.seat && !e.refunded) {
            e.refunded = true;
            pays.push({ from: p.seat, to: e.from, amt: e.amt, reason: "退税(未听牌退杠钱)", kind: "end" });
          }
        }
      }
      this.payMany(pays);
    }
    if (r.firstWinner !== null) r.dealer = r.firstWinner;
    r.summary = r.players.map((p) => {
      const lines = new Map();
      for (const e of r.ledger) {
        if (e.to === p.seat) lines.set(e.reason, (lines.get(e.reason) || 0) + e.amt);
        if (e.from === p.seat) lines.set(e.reason, (lines.get(e.reason) || 0) - e.amt);
      }
      return {
        seat: p.seat,
        lines: [...lines.entries()],
        delta: p.delta,
      };
    });

    await this.ctx.storage.deleteAlarm();
    const shouldSave = r.savedRound !== r.roundNo;
    this.save();

    if (shouldSave && this.env.DB) {
      try {
        await this.persistRoundToD1();
        r.savedRound = r.roundNo;
        this.save();
      } catch (e) {
        console.log(JSON.stringify({ level: "error", event: "d1_save_failed", err: String(e) }));
      }
    }
  }

  async persistRoundToD1() {
    const r = this.room;
    const humans = r.players.filter((p) => !p.isAI && p.userId);
    if (!humans.length) return;
    const matchId = `${r.code}-${r.roundNo}-${r.createdAt}`;
    const now = Date.now();
    const playersSummary = r.players.map((p) => ({
      name: p.name,
      delta: p.delta,
      won: !!p.won,
      fan: p.won ? p.won.fan.fan : 0,
      isAI: p.isAI,
    }));
    const stmts = [
      this.env.DB.prepare(
        "INSERT OR IGNORE INTO matches (id, mode, room_code, round_no, players_json, created_at) VALUES (?, 'room', ?, ?, ?, ?)"
      ).bind(matchId, r.code, r.roundNo, JSON.stringify(playersSummary), now),
    ];
    for (const p of humans) {
      const won = p.won ? 1 : 0;
      const fan = p.won ? p.won.fan.fan : 0;
      const fanName = p.won ? p.won.fan.name : p.endInfo || "";
      stmts.push(
        this.env.DB.prepare(
          "INSERT OR IGNORE INTO match_players (match_id, user_id, delta, won, fan, fan_name, grade, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(matchId, p.userId, p.delta, won, fan, fanName, now)
      );
      stmts.push(
        this.env.DB.prepare(
          `UPDATE users
           SET score = score + ?, games = games + 1, wins = wins + ?, best_fan = MAX(best_fan, ?)
           WHERE id = ?`
        ).bind(p.delta, won, won ? fan : 0, p.userId)
      );
    }
    await this.env.DB.batch(stmts);
  }

  // ===== Alarm：推进 AI 出牌 & 超时托管 =====
  async alarm() {
    const r = this.room;
    if (!r) return;
    const gp = this.gameProxy();

    if (r.phase === "lobby") {
      this.syncOnlineFlags();
      if (this.pruneStaleLobbySeats(false)) this.broadcast();
      return;
    }

    if (r.phase === "swap") {
      for (const p of r.players) {
        if (!r.swapPicks[p.seat]) r.swapPicks[p.seat] = MJ.AI.chooseSwap(gp, p.seat, p.level);
      }
      await this.checkSwapComplete();
      this.broadcast();
      return;
    }
    if (r.phase === "dingque") {
      for (const p of r.players) {
        if (r.quePicks[p.seat] === undefined) r.quePicks[p.seat] = MJ.AI.chooseQue(gp, p.seat, p.level);
      }
      await this.checkQueComplete();
      this.broadcast();
      return;
    }
    if (r.phase === "play" && r.subPhase === "self" && r.pendingSelf) {
      const s = r.pendingSelf.seat;
      const p = r.players[s];
      const lv = p.isAI ? p.level : 1;
      const act = MJ.AI.decideSelf(gp, s, r.pendingSelf, lv);
      await this.applySelfAction(s, act);
      this.broadcast();
      return;
    }
    if (r.phase === "play" && (r.subPhase === "respond" || r.subPhase === "qiangGang") && r.pendingResp) {
      const pr = r.pendingResp;
      for (const s of pr.order) {
        if (!pr.decisions[s]) {
          pr.decisions[s] = pr.opts[s].hu ? { type: "hu" } : { type: "pass" };
        }
      }
      await this.resolveResponsesIfReady();
      this.broadcast();
    }
  }

  // ===== HTTP / WebSocket entry =====
  async fetch(request) {
    const url = new URL(request.url);

    // Lightweight global online counter on reserved singleton "__presence__" (never touches SQLite)
    if (url.pathname === "/presence") {
      const now = Date.now();
      const TTL_MS = 65_000;
      const cid = (url.searchParams.get("cid") || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
      const isLeave = url.searchParams.get("leave") === "1" || request.method === "DELETE";
      if (cid.length >= 8) {
        if (isLeave) this.presence.delete(cid);
        else {
          this.presence.set(cid, now);
          if (this.presence.size > 5000) {
            const firstKey = this.presence.keys().next().value;
            if (firstKey !== undefined) this.presence.delete(firstKey);
          }
        }
      }
      for (const [k, ts] of this.presence.entries()) {
        if (now - ts > TTL_MS) this.presence.delete(k);
      }
      return Response.json(
        { online: this.presence.size },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const code = url.searchParams.get("code") || "0000";
    if (!this.room) {
      this.room = emptyRoom(code);
      this.save();
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      this.syncOnlineFlags();
      this.pruneStaleLobbySeats(false);
      return Response.json({
        code: this.room.code,
        phase: this.room.phase,
        roundNo: this.room.roundNo,
        humans: this.room.players.filter((p) => !p.isAI).length,
        onlineHumans: this.room.players.filter((p) => !p.isAI && p.online).length,
      });
    }

    const userId = request.headers.get("x-user-id");
    const nickname = decodeURIComponent(request.headers.get("x-user-nick") || "牌友");
    let avatar = request.headers.get("x-user-avatar") || "assets/avatar_player.jpg";
    let bio = decodeURIComponent(request.headers.get("x-user-bio") || "");
    const profileComplete = request.headers.get("x-profile-complete") === "1";
    // Only query D1 again when Worker couldn't forward a large custom base64 avatar via headers
    if (!profileComplete && userId && this.env.DB) {
      try {
        const urow = await this.env.DB.prepare("SELECT nickname, avatar, bio FROM users WHERE id = ?").bind(userId).first();
        if (urow) {
          avatar = urow.avatar || avatar;
          bio = urow.bio || "";
        }
      } catch {}
    }
    if (!userId) return new Response("Unauthorized", { status: 401 });

    // Refresh online flags and clear stale offline ghost seats in lobby before seating new player
    this.syncOnlineFlags();
    this.pruneStaleLobbySeats(false);

    // Join or reconnect
    let seatIdx = this.room.players.findIndex((p) => p.userId === userId);
    if (seatIdx < 0) {
      if (this.room.phase !== "lobby" && this.room.phase !== "end") {
        return new Response(JSON.stringify({ error: "牌局已经开始，无法中途加入" }), {
          status: 409,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      seatIdx = this.room.players.findIndex((p) => p.isAI);
      if (seatIdx < 0) {
        return new Response(JSON.stringify({ error: "房间已满（4/4）" }), {
          status: 409,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      const slot = this.room.players[seatIdx];
      Object.assign(slot, {
        userId,
        isAI: false,
        name: nickname,
        avatar,
        bio,
        pitch: 1.0,
        auto: false,
        micOn: false,
        online: true,
      });
      if (!this.room.hostId) this.room.hostId = userId;
      this.addLog(`👋 ${nickname} 进入了房间`);
    } else {
      const slot = this.room.players[seatIdx];
      slot.name = nickname;
      slot.avatar = avatar;
      slot.bio = bio;
      slot.auto = false;
      slot.online = true;
    }

    // Close any stale duplicate socket belonging to the same user (prevents duplicate audio/events across tabs/refresh)
    for (const oldWs of this.ctx.getWebSockets()) {
      const oldAtt = oldWs.deserializeAttachment();
      if (oldAtt && oldAtt.userId === userId) {
        try { oldWs.close(1000, "replaced"); } catch {}
      }
    }

    this.save();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    // Keep WebSocket attachment minimal (Cloudflare DO limit: 16,384 bytes — custom avatars must NOT go here)
    server.serializeAttachment({ userId });

    // Send initial state to everyone
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    const att = ws.deserializeAttachment();
    if (!att || !att.userId || !this.room) return;
    const r = this.room;
    const seat = r.players.findIndex((p) => p.userId === att.userId);
    if (seat < 0) return;

    if (msg.type === "chat") {
      const text = String(msg.text || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
      if (text) {
        if (!Array.isArray(r.chats)) r.chats = [];
        const entry = { seat, userId: att.userId, name: r.players[seat].name, text, ts: Date.now() };
        r.chats.push(entry);
        if (r.chats.length > 50) r.chats.splice(0, r.chats.length - 50);
        this.save();
        this.emitEvent({ kind: "chat", seat, userId: att.userId, name: entry.name, text, ts: entry.ts });
      }
      return;
    }

    // ===== 实时语音信令转发（WebRTC Offer/Answer/ICE，由服务端加盖 fromSeat 防伪造） =====
    if (msg.type === "rtc") {
      const toSeat = msg.toSeat | 0;
      const target = r.players[toSeat];
      if (!target || target.isAI || !target.userId || toSeat === seat) return;
      for (const otherWs of this.ctx.getWebSockets()) {
        const otherAtt = otherWs.deserializeAttachment();
        if (otherAtt && otherAtt.userId === target.userId) {
          try {
            otherWs.send(JSON.stringify({ type: "rtc", fromSeat: seat, data: msg.data }));
          } catch {}
        }
      }
      return;
    }

    if (msg.type === "mic") {
      r.players[seat].micOn = !!msg.on;
      this.save();
      this.broadcast();
      return;
    }

    if (msg.type === "profile") {
      const newNick = String(msg.nickname || "").replace(/[<>&"'`]/g, "").trim().slice(0, 16);
      const newBio = String(msg.bio || "").replace(/[<>&"'`]/g, "").trim().slice(0, 50);
      if (newNick) r.players[seat].name = newNick;
      if (msg.bio !== undefined) r.players[seat].bio = newBio;
      if (
        typeof msg.avatar === "string" &&
        (msg.avatar.startsWith("assets/avatar_") ||
          (msg.avatar.length <= 65000 && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(msg.avatar)))
      ) {
        r.players[seat].avatar = msg.avatar;
      }
      this.save();
      this.broadcast();
      return;
    }

    if (msg.type === "auto") {
      r.players[seat].auto = !!msg.on;
      const gp = this.gameProxy();
      if (r.players[seat].auto) {
        if (r.phase === "swap" && !r.swapPicks[seat]) {
          r.swapPicks[seat] = MJ.AI.chooseSwap(gp, seat, 3);
          await this.checkSwapComplete();
        } else if (r.phase === "dingque" && r.quePicks[seat] === undefined) {
          r.quePicks[seat] = MJ.AI.chooseQue(gp, seat, 3);
          await this.checkQueComplete();
        } else if (r.phase === "play") {
          if (r.subPhase === "self" && r.pendingSelf && r.pendingSelf.seat === seat) {
            await this.scheduleAlarm(450);
          } else if ((r.subPhase === "respond" || r.subPhase === "qiangGang") && r.pendingResp && r.pendingResp.opts[seat] && !r.pendingResp.decisions[seat]) {
            r.pendingResp.decisions[seat] = MJ.AI.decideResponse(gp, seat, r.pendingResp.tile, r.pendingResp.opts[seat], 3);
            await this.resolveResponsesIfReady();
          }
        }
      }
      this.save();
      this.broadcast();
      return;
    }

    if (msg.type === "leave") {
      const p = r.players[seat];
      const oldName = p.name;
      p.micOn = false;
      if (r.phase === "lobby" || r.phase === "end") {
        const score = p.score;
        Object.assign(p, defaultSeat(seat), { score });
        if (r.hostId === att.userId) {
          const next = r.players.find((x) => !x.isAI);
          r.hostId = next ? next.userId : null;
        }
        this.addLog(`${oldName} 离开了房间`);
        this.save();
        this.broadcast();
      } else {
        // 中途退出：立即切换为 AI 托管代打并加速推进，避免全桌干等
        p.auto = true;
        p.online = false;
        if (r.hostId === att.userId) {
          const nextOnline = r.players.find((x) => !x.isAI && x.userId !== att.userId && x.online);
          if (nextOnline) r.hostId = nextOnline.userId;
        }
        this.addLog(`${oldName} 暂时离开，已由 AI 托管代打（可随时重连）`);
        const gp = this.gameProxy();
        if (r.phase === "swap" && !r.swapPicks[seat]) {
          r.swapPicks[seat] = MJ.AI.chooseSwap(gp, seat, 3);
          await this.checkSwapComplete();
        } else if (r.phase === "dingque" && r.quePicks[seat] === undefined) {
          r.quePicks[seat] = MJ.AI.chooseQue(gp, seat, 3);
          await this.checkQueComplete();
        } else if (r.phase === "play") {
          if (r.subPhase === "self" && r.pendingSelf && r.pendingSelf.seat === seat) {
            await this.scheduleAlarm(450);
          } else if ((r.subPhase === "respond" || r.subPhase === "qiangGang") && r.pendingResp && r.pendingResp.opts[seat] && !r.pendingResp.decisions[seat]) {
            r.pendingResp.decisions[seat] = MJ.AI.decideResponse(gp, seat, r.pendingResp.tile, r.pendingResp.opts[seat], 3);
            await this.resolveResponsesIfReady();
          }
        }
        this.save();
        this.broadcast();
      }
      try { ws.close(1000, "left"); } catch {}
      return;
    }

    // Host controls
    if (r.hostId === att.userId && (r.phase === "lobby" || r.phase === "end")) {
      if (msg.type === "kick") {
        const tg = r.players[msg.seat | 0];
        if (tg && !tg.isAI && tg.userId !== att.userId && !tg.online) {
          const oldName = tg.name;
          const score = tg.score;
          Object.assign(tg, defaultSeat(tg.seat), { score });
          this.addLog(`${oldName} 已被房主移出房间`);
          this.save();
          this.broadcast();
        }
        return;
      }
      if (msg.type === "setSeat") {
        const tg = r.players[msg.seat | 0];
        if (tg && tg.isAI) {
          tg.level = Math.max(0, Math.min(3, msg.level | 0));
          this.save();
          this.broadcast();
        }
        return;
      }
      if (msg.type === "setCfg" && msg.cfg) {
        r.cfg = {
          swap3: !!msg.cfg.swap3,
          zimoJiaDi: !!msg.cfg.zimoJiaDi,
          cap: Math.max(3, Math.min(6, msg.cfg.cap | 0 || 4)),
          allowHint: msg.cfg.allowHint !== false,
        };
        this.save();
        this.broadcast();
        return;
      }
      if (msg.type === "start") {
        await this.startRound();
        return;
      }
    }

    // In-game moves
    if (r.phase === "swap" && msg.type === "swap" && !r.swapPicks[seat]) {
      const tiles = Array.isArray(msg.tiles) ? msg.tiles : [];
      if (
        tiles.length === 3 &&
        suit(tiles[0]) === suit(tiles[1]) &&
        suit(tiles[1]) === suit(tiles[2]) &&
        hasAllTiles(r.players[seat].hand, tiles)
      ) {
        r.swapPicks[seat] = tiles;
        await this.checkSwapComplete();
        this.broadcast();
      }
      return;
    }

    if (r.phase === "dingque" && msg.type === "dingque" && r.quePicks[seat] === undefined) {
      const q = msg.suit | 0;
      if (q >= 0 && q <= 2) {
        r.quePicks[seat] = q;
        await this.checkQueComplete();
        this.broadcast();
      }
      return;
    }

    if (r.phase === "play" && r.subPhase === "self" && msg.type === "self") {
      if (await this.applySelfAction(seat, msg.action || {})) {
        this.broadcast();
      }
      return;
    }

    if (
      r.phase === "play" &&
      (r.subPhase === "respond" || r.subPhase === "qiangGang") &&
      msg.type === "respond" &&
      r.pendingResp &&
      r.pendingResp.opts[seat] &&
      !r.pendingResp.decisions[seat]
    ) {
      const o = r.pendingResp.opts[seat];
      const t = String(msg.action || "pass");
      const allowed = (t === "hu" && o.hu) || (t === "gang" && o.gang) || (t === "peng" && o.peng) || t === "pass";
      if (!allowed) return;
      r.pendingResp.decisions[seat] = { type: t };
      await this.resolveResponsesIfReady();
      this.broadcast();
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    if (this.room) {
      this.syncOnlineFlags();
      const r = this.room;
      if (r.phase === "lobby") {
        this.save();
        if (r.players.some((p) => !p.isAI && !p.online)) {
          await this.scheduleAlarm(12_000);
        }
        this.broadcast();
        return;
      }
      const urgent =
        (r.phase === "swap" && r.players.some((p) => !p.isAI && !p.online && !r.swapPicks[p.seat])) ||
        (r.phase === "dingque" && r.players.some((p) => !p.isAI && !p.online && r.quePicks[p.seat] === undefined)) ||
        (r.phase === "play" && r.subPhase === "self" && r.pendingSelf && !r.players[r.pendingSelf.seat].online && !r.players[r.pendingSelf.seat].isAI) ||
        (r.phase === "play" && (r.subPhase === "respond" || r.subPhase === "qiangGang") && r.pendingResp &&
          r.pendingResp.order.some((s) => !r.pendingResp.decisions[s] && !r.players[s].online && !r.players[s].isAI));
      if (urgent) await this.scheduleAlarm(5000);
      this.broadcast();
    }
  }

  async webSocketError(ws) {
    try { ws.close(); } catch {}
    if (this.room) this.broadcast();
  }
}
