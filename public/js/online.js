/* 联网模块：账号登录/注册、云端战绩、排行榜、Durable Objects 好友房客户端 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;

  // ===== API 客户端 =====
  const Auth = (MJ.Auth = {
    user: null,
    recent: [],
    onlineAvailable: false,
  });

  async function api(path, opts) {
    const res = await fetch(path, Object.assign({
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    }, opts || {}));
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }
  Auth.api = api;

  Auth.check = async function () {
    if (location.protocol === "file:") { Auth.onlineAvailable = false; return null; }
    try {
      const h = await fetch("/api/health", { cache: "no-store" });
      if (!h.ok) { Auth.onlineAvailable = false; return null; }
      const d = await h.json();
      if (!d || !d.ok) { Auth.onlineAvailable = false; return null; }
      Auth.onlineAvailable = true;
      const me = await api("/api/auth/me", { method: "GET" });
      Auth.user = me.user || null;
      Auth.recent = me.recent || [];
      return Auth.user;
    } catch {
      Auth.onlineAvailable = false;
      return null;
    }
  };

  Auth.register = async function (payload) {
    const d = await api("/api/auth/register", { method: "POST", body: JSON.stringify(payload) });
    Auth.user = d.user;
    Auth.recent = [];
    return d.user;
  };

  Auth.login = async function (payload) {
    const d = await api("/api/auth/login", { method: "POST", body: JSON.stringify(payload) });
    Auth.user = d.user;
    await Auth.refreshMe();
    return d.user;
  };

  Auth.refreshMe = async function () {
    if (!Auth.onlineAvailable) return null;
    try {
      const d = await api("/api/auth/me", { method: "GET" });
      Auth.user = d.user || null;
      Auth.recent = d.recent || [];
      return Auth.user;
    } catch { return Auth.user; }
  };

  Auth.logout = async function () {
    try { await api("/api/auth/logout", { method: "POST" }); } catch {}
    Auth.user = null;
    Auth.recent = [];
  };

  Auth.updateProfile = async function (payload) {
    const d = await api("/api/profile", { method: "POST", body: JSON.stringify(payload) });
    Auth.user = d.user;
    return d.user;
  };

  Auth.leaderboard = async function () {
    const d = await api("/api/leaderboard", { method: "GET" });
    return d.list || [];
  };

  Auth.createRoom = async function () {
    const d = await api("/api/rooms", { method: "POST" });
    return d.code;
  };

  Auth.recordSolo = async function (summary, roundNo, reviews) {
    if (!Auth.onlineAvailable || !Auth.user || !summary || !summary[0]) return null;
    const me = summary[0];
    let grade = null;
    if (reviews && reviews.length) {
      const n = reviews.length;
      const cnt = { best: 0, good: 0, meh: 0, bad: 0 };
      reviews.forEach((r) => cnt[r.cls]++);
      const acc = Math.round(((cnt.best + cnt.good * 0.85 + cnt.meh * 0.45) / n) * 100);
      grade = "S";
      if (acc < 60 || cnt.bad >= 3) grade = "C";
      else if (acc < 78 || cnt.bad >= 2) grade = "B";
      else if (acc < 90 || cnt.bad >= 1) grade = "A";
    }
    try {
      const d = await api("/api/solo/record", {
        method: "POST",
        body: JSON.stringify({
          delta: me.delta,
          won: !!me.p.won,
          fan: me.p.won ? me.p.won.fan.fan : 0,
          fanName: me.p.won ? me.p.won.fan.name : (me.p.endInfo || ""),
          grade,
          roundNo,
          players: summary.map((s) => ({
            name: s.p.name,
            delta: s.delta,
            won: !!s.p.won,
            fan: s.p.won ? s.p.won.fan.fan : 0,
          })),
        }),
      });
      if (d.user) Auth.user = d.user;
      return d.user;
    } catch (e) {
      console.warn("recordSolo failed", e);
      return null;
    }
  };

  // ===== 联机好友房 Game 适配器（复用 MJ.UI / MJ.Advisor / MJ.Audio） =====
  MJ.OnlineGame = class OnlineGame {
    constructor(code, ui, callbacks) {
      this.code = code;
      this.ui = ui;
      this.cb = callbacks || {};
      this.isOnline = true;
      this.ws = null;
      this.closed = false;
      this.everOpened = false;
      this.retries = 0;
      this.state = null;
      this.mySrvSeat = 0;
      this.players = [0, 1, 2, 3].map((s) => ({
        seat: s, isHuman: s === 0, level: 3, score: 1000, name: "等待中",
        avatar: "assets/avatar_player.jpg", pitch: 1, emoji: "😎",
        hand: [], melds: [], river: [], history: [], que: -1, won: null,
        drawn: null, passHu: false, delta: 0, newTiles: [], draws: 0, endInfo: null,
      }));
      this.chats = [];
      this.chatSynced = false;
      this.cfg = { hint: true, swap3: true, zimoJiaDi: true, cap: 4, timeLimit: 35, speed: "normal" };
      this.wall = [];
      this.publicExtra = new Array(27).fill(0);
      this.phase = "lobby";
      this.turn = 0;
      this.dealer = 0;
      this.roundNo = 0;
      this.auto = false;
      this.lastDiscard = null;
      this.pending = null;
      this.pid = 0;
      this.timeLeft = 0;
      this.reviews = [];
      this.lastSeq = -1;
      this.lastPhase = "";
      this.lastRoundEndShown = 0;
      this.lastPendingKey = "";
      this.timerIv = null;
      this.pingIv = null;
      this.lastLogHead = "";
      this.speakingSeats = new Set();
      this.voice = MJ.Voice
        ? new MJ.Voice(this, {
            onToast: (msg) => this.ui && this.ui.toast && this.ui.toast(msg),
            onState: (micOn, speakerOn, speakingList) => {
              this.speakingSeats = new Set(speakingList || []);
              this.players.forEach((p) => { if (p) p.speaking = this.speakingSeats.has(p.srvSeat); });
              if (this.cb.onVoiceState) this.cb.onVoiceState(micOn, speakerOn, this.speakingSeats);
              if (this.phase === "play" || this.phase === "swap" || this.phase === "dingque") this.ui.renderAvatars();
            },
          })
        : null;
      this.connect();
    }

    toScreen(srv) { return (srv - this.mySrvSeat + 4) % 4; }
    toServer(scr) { return (scr + this.mySrvSeat) % 4; }

    connect() {
      if (this.closed) return;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${location.host}/ws/room/${this.code}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.everOpened = true;
        this.retries = 0;
        clearInterval(this.pingIv);
        this.pingIv = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, 20000);
      };
      ws.onmessage = (ev) => {
        if (ev.data === "pong") return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === "state") this.applyState(msg.state);
        else if (msg.type === "event") this.handleEvent(msg.event);
        else if (msg.type === "rtc" && this.voice) this.voice.handleSignal(msg.fromSeat, msg.data);
      };
      ws.onerror = () => {};
      ws.onclose = async (ev) => {
        clearInterval(this.pingIv);
        if (this.closed) return;
        if (ev.code === 1000 && ev.reason === "left") return;
        if (ev.code === 1000 && ev.reason === "replaced") {
          this.closed = true;
          if (this.cb.onError) this.cb.onError("你的账号已在另一页面/设备进入本房间");
          return;
        }
        if (ev.code === 1008) {
          this.closed = true;
          const msg = ev.reason && ev.reason !== "rejected" ? ev.reason : "无法加入房间（可能已满或已开局）";
          if (this.cb.onError) this.cb.onError(msg);
          return;
        }
        // WebSocket API hides HTTP 401/409 reasons — inspect immediately when initial join fails
        if (!this.everOpened) {
          try {
            const meRes = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
            if (meRes.ok) {
              const meData = await meRes.json();
              if (!meData || !meData.user) {
                this.closed = true;
                if (this.cb.onError) this.cb.onError("登录已过期，请重新登录后再加入房间");
                return;
              }
            }
            const infoRes = await fetch(`/api/rooms/${this.code}`, { cache: "no-store" });
            if (infoRes.ok) {
              const info = await infoRes.json();
              if (info.humans >= 4 && info.onlineHumans >= 4) {
                this.closed = true;
                if (this.cb.onError) this.cb.onError("房间已满（4/4）");
                return;
              }
              if (info.phase !== "lobby" && info.phase !== "end" && info.onlineHumans >= info.humans) {
                this.closed = true;
                if (this.cb.onError) this.cb.onError("牌局已经开始，无法中途加入");
                return;
              }
            }
          } catch {}
        }
        if (this.closed) return;
        if (this.retries < 5) {
          const delay = Math.min(8000, 1000 * Math.pow(1.6, this.retries++));
          if (this.cb.onStatus) this.cb.onStatus("连接断开，正在自动重连…");
          setTimeout(() => this.connect(), delay);
        } else if (this.cb.onError) {
          this.cb.onError("无法连接房间，请检查房号或登录后重试");
        }
      };
    }

    send(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
      }
    }

    abort() {
      this.closed = true;
      clearInterval(this.timerIv);
      clearInterval(this.pingIv);
      if (this.voice) { this.voice.destroy(); this.voice = null; }
      if (this.ws) { try { this.ws.close(1000, "left"); } catch {} }
    }

    leave(permanent = false) {
      if (permanent) this.send({ type: "leave", permanent: true });
      else this.send({ type: "leave" });
      this.abort();
    }

    toggleMic() { return this.voice ? this.voice.toggleMic() : Promise.resolve(false); }
    toggleSpeaker() { return this.voice ? this.voice.toggleSpeaker() : false; }
    syncProfile(user) {
      if (user) this.send({ type: "profile", nickname: user.nickname, avatar: user.avatar, bio: user.bio || "" });
    }

    setSeatLevel(srvSeat, level) { this.send({ type: "setSeat", seat: srvSeat, level }); }
    setCfg(cfg) { this.send({ type: "setCfg", cfg }); }
    startGame() { this.send({ type: "start" }); }
    chat(text) { this.send({ type: "chat", text }); }
    setAuto(on) { this.auto = !!on; this.send({ type: "auto", on: !!on }); }

    selfCtx() {
      return { zimo: true, gangHua: !!(this.state && this.state.afterKong), haidi: this.wall.length === 0 };
    }
    ronCtx(data) {
      return {
        zimo: false,
        gangPao: !!(data && data.afterKong),
        haidi: this.wall.length === 0,
        qiangGang: !!(data && data.qiangGang),
      };
    }

    handleEvent(ev) {
      if (!ev) return;
      if (ev.kind === "dice") MJ.Audio.dice();
      else if (ev.kind === "draw" && this.toScreen(ev.seat) === 0) MJ.Audio.draw();
      else if (ev.kind === "discard") {
        const scr = this.toScreen(ev.seat);
        MJ.Audio.tile();
        MJ.Audio.speak(MJ.speakName(ev.tile), ev.pitch || 1, true);
        this.ui.discardPreview(scr, ev.tile);
      } else if (ev.kind === "fx") {
        const scr = this.toScreen(ev.seat);
        this.ui.fx(ev.text, scr, ev.fxKind || "peng");
        if (ev.fxKind === "hu") MJ.Audio.hu();
        else if (ev.fxKind === "gang") MJ.Audio.gang(!!ev.rain);
        else MJ.Audio.peng();
        if (ev.speak) MJ.Audio.speak(ev.speak, ev.pitch || 1, true);
      } else if (ev.kind === "pay" && Array.isArray(ev.net)) {
        ev.net.forEach((v, srv) => { if (v) this.ui.floatScore(this.toScreen(srv), v); });
        MJ.Audio.coins();
      } else if (ev.kind === "banner") {
        this.ui.banner(ev.text, 1500);
      } else if (ev.kind === "chat") {
        const scr = this.toScreen(ev.seat);
        const name = ev.name || (this.players[scr] && this.players[scr].name) || "牌友";
        const item = { name, text: ev.text, isMe: scr === 0, ts: ev.ts || Date.now() };
        this.chats.push(item);
        if (this.chats.length > 50) this.chats.shift();
        this.ui.say(scr, ev.text);
        if (this.cb.onChat) this.cb.onChat(item);
        if (scr === 0 && ev.text.length <= 16) MJ.Audio.speak(ev.text, 1.0, true);
      }
    }

    applyState(st) {
      this.state = st;
      this.mySrvSeat = st.mySeat >= 0 ? st.mySeat : 0;
      const allowHint = st.cfg.allowHint !== false;
      this.cfg = Object.assign({}, this.cfg, st.cfg, { hint: allowHint && (this.cb.getHint ? this.cb.getHint() : true) });
      if (this.cb.onHintAllowed) this.cb.onHintAllowed(allowHint);
      this.phase = st.phase;
      this.roundNo = st.roundNo;
      this.dealer = this.toScreen(st.dealer);
      this.turn = this.toScreen(st.turn);
      this.wall = { length: st.wallCount };
      this.publicExtra = st.publicExtra || new Array(27).fill(0);
      this.lastDiscard = st.lastDiscard ? { seat: this.toScreen(st.lastDiscard.seat), tile: st.lastDiscard.tile } : null;

      // Sync rotated players array
      const nextPlayers = new Array(4);
      for (const sp of st.players) {
        const scr = this.toScreen(sp.seat);
        const hand = scr === 0 || st.phase === "end" ? sp.hand.slice() : new Array(sp.handCount).fill(0);
        const melds = sp.melds.map((m) => ({
          type: m.type,
          sub: m.sub,
          from: m.from !== undefined ? this.toScreen(m.from) : undefined,
          tile: m.tile,
        }));
        nextPlayers[scr] = {
          seat: scr,
          srvSeat: sp.seat,
          userId: sp.userId,
          isAI: sp.isAI,
          isHuman: scr === 0,
          level: sp.level,
          score: sp.score,
          auto: sp.auto,
          online: sp.online,
          micOn: !!sp.micOn,
          speaking: this.speakingSeats.has(sp.seat),
          bio: sp.bio || "",
          name: sp.name + (!sp.isAI && !sp.online ? "(离线)" : ""),
          avatar: sp.avatar,
          pitch: sp.pitch || 1,
          emoji: sp.isAI ? "🤖" : "😎",
          hand,
          melds,
          river: sp.river.slice(),
          history: sp.history.slice(),
          que: sp.que,
          won: sp.won ? Object.assign({}, sp.won, { from: sp.won.from !== undefined ? this.toScreen(sp.won.from) : undefined }) : null,
          drawn: scr === 0 ? sp.drawn : (sp.hasDrawn ? 0 : null),
          passHu: sp.passHu,
          delta: sp.delta,
          newTiles: sp.newTiles || [],
          draws: sp.draws || 0,
          endInfo: sp.endInfo,
        };
      }
      this.players = nextPlayers;
      this.auto = !!this.players[0].auto;
      if (!this.chatSynced && Array.isArray(st.chats)) {
        this.chatSynced = true;
        this.chats = st.chats.map((c) => {
          const scr = this.toScreen(c.seat);
          return { name: c.name || "牌友", text: c.text, isMe: scr === 0, ts: c.ts || 0 };
        });
        if (this.cb.onChatHistory) this.cb.onChatHistory(this.chats);
      }
      if (this.voice) this.voice.syncPeers(st);

      // Sync logs safely (prevent XSS from nicknames)
      const logSig = `${st.seq}:${st.logs ? st.logs.length : 0}`;
      if (st.logs && logSig !== this.lastLogHead) {
        this.lastLogHead = logSig;
        this.ui.$hintLog.innerHTML = "";
        for (const x of st.logs) {
          const div = document.createElement("div");
          div.textContent = x;
          this.ui.$hintLog.appendChild(div);
        }
      }

      // Countdown timer
      clearInterval(this.timerIv);
      if (st.deadline && (st.phase === "play" || st.phase === "swap" || st.phase === "dingque")) {
        const tick = () => {
          const left = Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000));
          this.timeLeft = left;
          this.ui.renderCompass();
        };
        tick();
        this.timerIv = setInterval(tick, 1000);
      } else {
        this.timeLeft = 0;
      }

      // Lobby state notification
      if (st.phase === "lobby") {
        this.lastPhase = "lobby";
        this.pending = null;
        if (this.cb.onLobby) this.cb.onLobby(st);
        return;
      }

      // Entering active game from lobby, reconnect, or next round
      const activePhase = st.phase === "swap" || st.phase === "dingque" || st.phase === "play";
      if (this.cb.onPlayStart && activePhase && this.lastPhase !== "swap" && this.lastPhase !== "dingque" && this.lastPhase !== "play") {
        this.reviews = [];
        this.ui.reveal = false;
        this.cb.onPlayStart(st);
      }
      this.lastPhase = st.phase;

      // Phase banners with live "waiting for ..." player names
      if (st.phase === "swap") {
        const doneSet = new Set(st.swapDone || []);
        const waitNames = st.players.filter((p) => !doneSet.has(p.seat)).map((p) => p.name);
        this.ui.banner(doneSet.has(this.mySrvSeat) && waitNames.length
          ? `已选好换牌 ✓ · 等待：${waitNames.join("、")}`
          : "换三张：选择同一花色的 3 张牌");
      } else if (st.phase === "dingque") {
        const doneSet = new Set(st.queDone || []);
        const waitNames = st.players.filter((p) => !doneSet.has(p.seat)).map((p) => p.name);
        this.ui.banner(doneSet.has(this.mySrvSeat) && waitNames.length
          ? `已定缺 ✓ · 等待：${waitNames.join("、")}`
          : "定缺：选择一门必须打光的花色");
      }

      // Sync pending prompt (using monotonic server pid so consecutive identical states never drop)
      if (st.pending) {
        const p = st.pending;
        const mappedData = Object.assign({}, p.data);
        if (mappedData.from !== undefined) mappedData.from = this.toScreen(mappedData.from);
        const key = p.pid || `${st.roundNo}:${p.kind}:${st.turn}:${st.seq}`;
        if (key !== this.lastPendingKey) {
          this.lastPendingKey = key;
          this.pending = { kind: p.kind, data: mappedData, id: ++this.pid };
          this.ui.onPending(this.pending);
        }
      } else {
        if (this.pending) {
          this.pending = null;
          this.lastPendingKey = "";
          this.ui.onPendingDone();
        }
      }

      // Render table (reveal hands only when round ended)
      this.ui.render(st.phase === "end");

      // Settlement modal on round end
      if (st.phase === "end" && st.summary && this.lastRoundEndShown !== st.roundNo) {
        this.lastRoundEndShown = st.roundNo;
        const summary = [0, 1, 2, 3].map((scr) => {
          const p = this.players[scr];
          const sItem = st.summary.find((x) => x.seat === p.srvSeat) || { lines: [], delta: p.delta };
          return { p, lines: sItem.lines, delta: sItem.delta };
        });
        Auth.refreshMe().then(() => { if (this.cb.onAuthUpdate) this.cb.onAuthUpdate(); });
        if (this.cb.onRoundEnd) this.cb.onRoundEnd(summary, st);
      }
    }

    humanAct(action) {
      const p = this.pending;
      if (!p || action == null) return;
      this.pending = null;
      this.lastPendingKey = "";
      this.ui.onPendingDone();
      if (p.kind === "swap3") this.send({ type: "swap", tiles: action });
      else if (p.kind === "dingque") this.send({ type: "dingque", suit: action });
      else if (p.kind === "self") this.send({ type: "self", action });
      else if (p.kind === "respond") this.send({ type: "respond", action: action.type });
    }
  };
})();
