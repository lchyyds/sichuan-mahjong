/* 游戏流程：血战到底 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  const SPEED = { slow: 1.5, normal: 1, fast: 0.5 };

  class AbortErr extends Error {}

  MJ.Game = class Game {
    constructor(cfg, ui) {
      this.cfg = cfg;
      this.ui = ui;
      const defs = [
        { name: '我', avatar: 'assets/avatar_player.jpg', pitch: 1.0, emoji: '😎' },
        { name: '川妹子', avatar: 'assets/avatar_girl.jpg', pitch: 1.45, emoji: '👧' },
        { name: '茶馆老王', avatar: 'assets/avatar_uncle.jpg', pitch: 0.65, emoji: '🧔' },
        { name: '熊猫团团', avatar: 'assets/avatar_panda.jpg', pitch: 1.15, emoji: '🐼' },
      ];
      const saved = JSON.parse(localStorage.getItem('scmj_scores_v2') || '[1000,1000,1000,1000]');
      this.players = defs.map((d, i) => Object.assign({ seat: i, isHuman: i === 0, level: i === 0 ? 3 : cfg.levels[i - 1], score: saved[i] ?? 1000 }, d));
      this.dealer = 0;
      this.roundNo = 0;
      this.auto = false;
      this.pending = null;
      this.pid = 0;
      this.aborted = false;
      this.phase = 'idle';
      this.wall = [];
      this.publicExtra = new Array(27).fill(0);
      this.players.forEach((p) => this.resetPlayer(p));
    }
    resetPlayer(p) {
      Object.assign(p, { hand: [], melds: [], river: [], history: [], que: -1, won: null, drawn: null, passHu: false, delta: 0, newTiles: [], draws: 0, endInfo: null });
    }
    saveScores() { localStorage.setItem('scmj_scores_v2', JSON.stringify(this.players.map((p) => p.score))); }
    delay(ms) {
      return new Promise((res, rej) => {
        setTimeout(() => (this.aborted ? rej(new AbortErr()) : res()), ms * (SPEED[this.cfg.speed] || 1));
      });
    }
    check() { if (this.aborted) throw new AbortErr(); }
    abort() {
      this.aborted = true;
      if (this.pending) { const p = this.pending; this.pending = null; p.reject(new AbortErr()); }
      clearInterval(this.timerIv);
    }
    active() { return this.players.filter((p) => !p.won); }
    nextActive(s) {
      for (let k = 1; k <= 3; k++) { const q = (s + k) % 4; if (!this.players[q].won) return q; }
      return s;
    }
    log(t) { this.ui.log(t); }
    say(seat, key, prob) {
      if (prob !== undefined && Math.random() > prob) return;
      const list = MJ.BANTER && MJ.BANTER[key];
      if (!list || !list.length || !this.ui.say) return;
      const text = list[(Math.random() * list.length) | 0];
      this.ui.say(seat, text);
    }
    sortHand(p) {
      const q = p.que;
      p.hand.sort((a, b) => {
        const qa = suit(a) === q ? 1 : 0, qb = suit(b) === q ? 1 : 0;
        return qa - qb || a - b;
      });
    }
    removeTiles(p, t, n) {
      for (let k = 0; k < n; k++) { const i = p.hand.indexOf(t); if (i >= 0) p.hand.splice(i, 1); }
    }

    // ===== 计分 =====
    payMany(list) {
      const net = [0, 0, 0, 0];
      for (const e of list) {
        const f = this.players[e.from], to = this.players[e.to];
        f.delta -= e.amt; to.delta += e.amt; f.score -= e.amt; to.score += e.amt;
        net[e.from] -= e.amt; net[e.to] += e.amt;
        this.ledger.push(e);
      }
      net.forEach((v, s) => v && this.ui.floatScore(s, v));
      if (list.length) MJ.Audio.coins();
      this.saveScores();
    }

    // ===== 等待玩家操作 =====
    waitHuman(kind, data) {
      this.check();
      return new Promise((resolve, reject) => {
        this.pending = { kind, data, resolve, reject, id: ++this.pid };
        this.ui.onPending(this.pending);
        if (this.auto) this.schedAuto();
        else this.startTimer();
      });
    }
    startTimer() {
      clearInterval(this.timerIv);
      this.timeLeft = 0;
      const lim = this.cfg.timeLimit | 0;
      if (!lim || !this.pending) { this.ui.renderCompass(); return; }
      this.timeLeft = this.pending.kind === 'respond' ? Math.min(lim, 10) : lim;
      const id = this.pending.id;
      this.ui.renderCompass();
      this.timerIv = setInterval(() => {
        if (!this.pending || this.pending.id !== id) { clearInterval(this.timerIv); return; }
        this.timeLeft--;
        if (this.timeLeft <= 5 && this.timeLeft > 0) MJ.Audio.tick();
        this.ui.renderCompass();
        if (this.timeLeft <= 0) { clearInterval(this.timerIv); this.humanAct(this.autoAction(this.pending, true)); }
      }, 1000);
    }
    schedAuto() {
      const id = this.pending && this.pending.id;
      setTimeout(() => {
        if (this.pending && this.pending.id === id && this.auto) this.humanAct(this.autoAction(this.pending));
      }, 500 * (SPEED[this.cfg.speed] || 1));
    }
    setAuto(on) {
      this.auto = on;
      if (on && this.pending) this.schedAuto();
    }
    autoAction(pd, timeout) {
      const lv = timeout ? 1 : 3;
      const d = pd.data;
      switch (pd.kind) {
        case 'self':
          if (timeout) return d.canZimo ? { type: 'zimo' } : { type: 'discard', tile: MJ.AI.chooseDiscard(this, 0, 1, d.discardable) };
          return MJ.AI.decideSelf(this, 0, d, lv);
        case 'respond': return timeout ? (d.opts.hu ? { type: 'hu' } : { type: 'pass' }) : MJ.AI.decideResponse(this, 0, d.tile, d.opts, lv);
        case 'swap3': return MJ.AI.chooseSwap(this, 0, 2);
        case 'dingque': return MJ.AI.chooseQue(this, 0, 2);
      }
    }
    humanAct(action) {
      const p = this.pending;
      if (!p || action == null) return;
      this.pending = null;
      clearInterval(this.timerIv);
      this.timeLeft = 0;
      this.ui.onPendingDone();
      p.resolve(action);
    }

    // ===== 一局 =====
    async playRound() {
      this.roundNo++;
      this.players.forEach((p) => this.resetPlayer(p));
      this.ledger = [];
      this.reviews = [];
      this.publicExtra = new Array(27).fill(0);
      this.lastDiscard = null;
      this.anyCall = false;
      this.winOrder = 0;
      this.firstWinner = null;
      this.turn = this.dealer;
      this.afterKong = false;
      this.phase = 'deal';
      const wall = [];
      for (let t = 0; t < 27; t++) for (let k = 0; k < 4; k++) wall.push(t);
      for (let i = wall.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [wall[i], wall[j]] = [wall[j], wall[i]]; }
      this.wall = wall;
      this.ui.log(`—— 第 ${this.roundNo} 局开始，${this.players[this.dealer].name} 坐庄 ——`);
      MJ.Audio.dice();
      this.ui.render(false);
      await this.delay(400);
      // 发牌动画：4 张一轮
      for (let r = 0; r < 4; r++) {
        for (let k = 0; k < 4; k++) {
          const p = this.players[(this.dealer + k) % 4];
          const n = r < 3 ? 4 : 1;
          p.hand.push(...this.wall.splice(0, n));
          this.sortHand(p);
        }
        MJ.Audio.draw();
        this.ui.render();
        await this.delay(220);
      }
      const d = this.players[this.dealer];
      d.drawn = this.wall.shift();
      d.hand.push(d.drawn);
      this.players.forEach((p) => this.sortHand(p));
      this.ui.render();
      await this.delay(300);

      if (this.cfg.swap3) await this.swapPhase();
      await this.dingquePhase();
      this.phase = 'play';
      await this.mainLoop();
      return this.endRound();
    }

    async swapPhase() {
      this.phase = 'swap';
      this.ui.banner('换三张：选择同一花色的 3 张牌');
      const picks = [];
      for (let s = 1; s < 4; s++) picks[s] = MJ.AI.chooseSwap(this, s, this.players[s].level);
      picks[0] = this.players[0].isHuman ? await this.waitHuman('swap3', {}) : MJ.AI.chooseSwap(this, 0, this.players[0].level);
      const off = [1, 2, 3][(Math.random() * 3) | 0];
      for (let s = 0; s < 4; s++) picks[s].forEach((t) => this.removeTiles(this.players[s], t, 1));
      this.ui.render();
      MJ.Audio.whoosh();
      const label = off === 1 ? '顺时针换牌：给下家' : off === 2 ? '对家换牌' : '逆时针换牌：给上家';
      this.ui.banner(label, 1300);
      await this.delay(900);
      for (let s = 0; s < 4; s++) {
        const tg = this.players[(s + off) % 4];
        tg.hand.push(...picks[s]);
        tg.newTiles = picks[s].slice();
      }
      const d = this.players[this.dealer];
      if (d.drawn !== null && !d.hand.includes(d.drawn)) d.drawn = null;
      this.players.forEach((p) => this.sortHand(p));
      this.log(`换三张（${label}）：你换出 ${picks[0].map(MJ.name).join(' ')}，换入 ${picks[(4 - off) % 4].map(MJ.name).join(' ')}`);
      MJ.Audio.draw();
      this.ui.render();
      await this.delay(1200);
      this.players.forEach((p) => (p.newTiles = []));
    }

    async dingquePhase() {
      this.phase = 'dingque';
      this.ui.banner('定缺：选择一门花色，这门牌必须全部打掉');
      const qs = [];
      for (let s = 1; s < 4; s++) qs[s] = MJ.AI.chooseQue(this, s, this.players[s].level);
      qs[0] = this.players[0].isHuman ? await this.waitHuman('dingque', {}) : MJ.AI.chooseQue(this, 0, this.players[0].level);
      this.players.forEach((p, s) => { p.que = qs[s]; this.sortHand(p); });
      MJ.Audio.button();
      this.log('定缺：' + this.players.map((p) => `${p.name}缺${MJ.SUIT[p.que]}`).join('，'));
      this.ui.render();
      await this.delay(700);
    }

    selfOptions(p, drawn) {
      const c = MJ.counts(p.hand);
      const ex = p.melds.length;
      const tianhu = p.seat === this.dealer && p.history.length === 0 && !this.anyCall;
      const canZimo = (drawn !== null || tianhu) && MJ.isWin(c, p.que, ex);
      const gangs = [];
      if (this.wall.length > 0) {
        for (let t = 0; t < 27; t++) if (c[t] === 4 && suit(t) !== p.que) gangs.push({ type: 'angang', tile: t });
        for (const m of p.melds) if (m.type === 'peng' && c[m.tile] >= 1) gangs.push({ type: 'bagang', tile: m.tile });
      }
      const must = MJ.hasQue(c, p.que);
      const discardable = [];
      for (let t = 0; t < 27; t++) if (c[t] && (!must || suit(t) === p.que)) discardable.push(t);
      return { canZimo, gangs, discardable, drawn };
    }
    selfCtx(p, zimo) {
      return {
        zimo: true,
        gangHua: this.afterKong,
        haidi: this.wall.length === 0,
        tianhu: p.seat === this.dealer && p.history.length === 0 && !this.anyCall && p.draws === 0,
        dihu: p.seat !== this.dealer && p.history.length === 0 && !this.anyCall && p.draws === 1,
      };
    }
    ronCtx(data) {
      return { zimo: false, gangPao: !!data.afterKong, haidi: this.wall.length === 0, qiangGang: !!data.qiangGang, dihu: !!data.firstDiscard };
    }

    async mainLoop() {
      let turn = this.dealer, needDraw = false;
      this.afterKong = false;
      while (true) {
        this.check();
        if (this.active().length <= 1) break;
        const p = this.players[turn];
        this.turn = turn;
        let drawn = null;
        if (needDraw) {
          if (this.wall.length === 0) break;
          drawn = this.afterKong ? this.wall.pop() : this.wall.shift();
          p.hand.push(drawn);
          p.drawn = drawn;
          p.passHu = false;
          p.draws++;
          if (p.isHuman) MJ.Audio.draw();
          this.ui.render();
          await this.delay(p.isHuman ? 150 : 260);
        } else {
          this.ui.render();
        }
        const opt = this.selfOptions(p, drawn);
        let act;
        if (p.isHuman) act = await this.waitHuman('self', opt);
        else {
          await this.delay(450 + Math.random() * 350);
          act = MJ.AI.decideSelf(this, turn, opt);
        }
        this.check();
        if (act.type === 'zimo' && opt.canZimo) {
          await this.doZimo(p);
          turn = this.nextActive(turn); needDraw = true; this.afterKong = false;
          continue;
        }
        if (act.type === 'angang' || act.type === 'bagang') {
          const robbed = await this.doSelfGang(p, act);
          if (robbed !== null) { turn = this.nextActive(robbed); needDraw = true; this.afterKong = false; continue; }
          needDraw = true; this.afterKong = true;
          continue;
        }
        let tile = act.tile;
        if (!opt.discardable.includes(tile)) tile = opt.discardable[opt.discardable.length - 1];
        await this.doDiscard(p, tile);
        const res = await this.handleResponses(p, tile, this.afterKong);
        this.afterKong = false;
        if (res.type === 'hu') { turn = this.nextActive(res.last); needDraw = true; continue; }
        if (res.type === 'gang') { turn = res.seat; needDraw = true; this.afterKong = true; continue; }
        if (res.type === 'peng') { turn = res.seat; needDraw = false; continue; }
        turn = this.nextActive(turn);
        needDraw = true;
      }
    }

    async doDiscard(p, tile) {
      this.removeTiles(p, tile, 1);
      p.drawn = null;
      p.passHu = false;
      p.river.push(tile);
      p.history.push(tile);
      this.sortHand(p);
      this.lastDiscard = { seat: p.seat, tile };
      MJ.Audio.tile();
      MJ.Audio.speak(MJ.speakName(tile), p.pitch, true);
      this.ui.render();
      this.ui.discardPreview(p.seat, tile);
      await this.delay(350);
    }

    canHu(q, tile) {
      if (q.won || q.passHu) return false;
      const c = MJ.counts(q.hand);
      c[tile]++;
      return MJ.isWin(c, q.que, q.melds.length);
    }

    async handleResponses(p, tile, afterKong) {
      const order = [1, 2, 3].map((k) => this.players[(p.seat + k) % 4]).filter((q) => !q.won);
      const dec = new Map();
      const huCands = [];
      for (const q of order) {
        const n = q.hand.filter((t) => t === tile).length;
        const opts = {
          hu: this.canHu(q, tile),
          gang: this.wall.length > 0 && suit(tile) !== q.que && n >= 3,
          peng: this.wall.length > 0 && suit(tile) !== q.que && n >= 2,
        };
        if (!opts.hu && !opts.gang && !opts.peng) continue;
        if (opts.hu) huCands.push(q);
        dec.set(q, { opts });
      }
      if (!dec.size) return { type: 'none' };
      // 电脑先决定，再问玩家
      const firstDiscard = p.seat === this.dealer && p.history.length === 1 && !this.anyCall;
      for (const [q, d] of dec) if (!q.isHuman) d.act = MJ.AI.decideResponse(this, q.seat, tile, d.opts);
      for (const [q, d] of dec) if (q.isHuman) {
        this.ui.render();
        d.act = await this.waitHuman('respond', { tile, from: p.seat, opts: d.opts, afterKong, firstDiscard });
      }
      const winners = order.filter((q) => dec.has(q) && dec.get(q).act.type === 'hu' && dec.get(q).opts.hu);
      for (const q of huCands) if (!winners.includes(q)) { q.passHu = true; if (q.isHuman) this.log('你选择了过，进入"过手胡"状态（本轮再次行动前不能点炮胡）'); }
      if (winners.length) {
        await this.doRon(winners, p, tile, { afterKong, firstDiscard });
        return { type: 'hu', last: winners[winners.length - 1].seat };
      }
      for (const [q, d] of dec) {
        if (d.act.type === 'gang' && d.opts.gang) {
          this.anyCall = true;
          this.removeTiles(q, tile, 3);
          p.river.pop();
          q.melds.push({ type: 'gang', sub: 'ming', tile, from: p.seat });
          this.ui.fx('刮风', q.seat, 'gang');
          this.say(q.seat, 'gang', 0.85);
          MJ.Audio.gang(false);
          MJ.Audio.speak('杠', q.pitch, true);
          this.log(`${q.name} 直杠 ${MJ.name(tile)}（刮风），${p.name} 付 2 分`);
          this.payMany([{ from: p.seat, to: q.seat, amt: 2, reason: '刮风(直杠)', kind: 'gang' }]);
          this.lastDiscard = null;
          this.ui.render();
          await this.delay(900);
          return { type: 'gang', seat: q.seat };
        }
        if ((d.act.type === 'peng' || d.act.type === 'gang') && d.opts.peng) {
          this.anyCall = true;
          this.removeTiles(q, tile, 2);
          p.river.pop();
          q.melds.push({ type: 'peng', tile, from: p.seat });
          this.ui.fx('碰', q.seat, 'peng');
          this.say(q.seat, 'peng', 0.65);
          MJ.Audio.peng();
          MJ.Audio.speak('碰', q.pitch, true);
          this.log(`${q.name} 碰 ${MJ.name(tile)}`);
          this.lastDiscard = null;
          this.ui.render();
          await this.delay(700);
          return { type: 'peng', seat: q.seat };
        }
      }
      return { type: 'none' };
    }

    markWin(w, info) {
      w.won = Object.assign({ order: ++this.winOrder }, info);
      if (this.firstWinner === null) this.firstWinner = info.type === 'ron' && info.multi ? info.from : w.seat;
    }

    async doZimo(p) {
      const c = MJ.counts(p.hand);
      const ctx = this.selfCtx(p, true);
      const f = MJ.calcFan(c, p.melds, ctx, this.cfg.cap);
      const tile = p.drawn !== null ? p.drawn : p.hand[p.hand.length - 1];
      p.drawn = null;
      const amt = f.value + (this.cfg.zimoJiaDi ? 1 : 0);
      const pays = this.active().filter((q) => q !== p).map((q) => ({ from: q.seat, to: p.seat, amt, reason: `自摸 ${f.name} ${f.fan}番`, kind: 'hu' }));
      this.markWin(p, { type: 'zimo', tile, fan: f });
      this.publicExtra[tile]++;
      this.ui.fx(ctx.gangHua ? '杠上花' : '自摸', p.seat, 'hu');
      this.say(p.seat, 'zimo', 1);
      MJ.Audio.hu();
      MJ.Audio.speak(ctx.gangHua ? '杠上开花' : '自摸', p.pitch, true);
      this.log(`🎉 ${p.name} 自摸 ${MJ.name(tile)}：${f.name}（${f.fan}番），每家付 ${amt}`);
      this.payMany(pays);
      this.ui.render();
      await this.delay(1800);
    }

    async doRon(winners, from, tile, ex) {
      const pays = [];
      const multi = winners.length > 1;
      for (const w of winners) {
        const c = MJ.counts(w.hand);
        c[tile]++;
        const f = MJ.calcFan(c, w.melds, this.ronCtx(Object.assign({}, ex)), this.cfg.cap);
        w.hand.push(tile);
        this.markWin(w, { type: 'ron', tile, from: from.seat, fan: f, multi });
        pays.push({ from: from.seat, to: w.seat, amt: f.value, reason: `${ex.qiangGang ? '抢杠胡' : '点炮'} ${f.name} ${f.fan}番`, kind: 'hu' });
        this.log(`🎉 ${w.name} 胡 ${from.name} 的 ${MJ.name(tile)}：${f.name}（${f.fan}番），${from.name} 付 ${f.value}`);
        this.ui.fx(ex.qiangGang ? '抢杠' : '胡', w.seat, 'hu');
        this.say(w.seat, 'hu', 1);
      }
      if (!from.isHuman) this.say(from.seat, 'dealIn', 0.7);
      if (ex.qiangGang) this.removeTiles(from, tile, 1);
      else from.river.pop();
      this.publicExtra[tile]++;
      this.lastDiscard = null;
      if (multi) setTimeout(() => this.ui.fx('一炮多响', from.seat, 'gang'), 500);
      MJ.Audio.hu();
      MJ.Audio.speak(multi ? '一炮多响' : '胡了', winners[0].pitch, true);
      this.payMany(pays);
      this.ui.render();
      await this.delay(1900);
    }

    async doSelfGang(p, g) {
      const others = this.active().filter((q) => q !== p);
      if (g.type === 'angang') {
        this.removeTiles(p, g.tile, 4);
        p.melds.push({ type: 'gang', sub: 'an', tile: g.tile });
        p.drawn = null;
        this.anyCall = true;
        this.ui.fx('下雨', p.seat, 'gang');
        MJ.Audio.gang(true);
        MJ.Audio.speak('杠', p.pitch, true);
        this.log(`${p.name} 暗杠（下雨），每家付 2 分`);
        this.payMany(others.map((q) => ({ from: q.seat, to: p.seat, amt: 2, reason: '下雨(暗杠)', kind: 'gang' })));
        this.ui.render();
        await this.delay(900);
        return null;
      }
      // 巴杠：先检查抢杠胡
      const tile = g.tile;
      MJ.Audio.speak('杠', p.pitch, true);
      const order = [1, 2, 3].map((k) => this.players[(p.seat + k) % 4]).filter((q) => !q.won && this.canHu(q, tile));
      const winners = [];
      for (const q of order) {
        let a;
        if (q.isHuman) { this.ui.render(); a = await this.waitHuman('respond', { tile, from: p.seat, opts: { hu: true }, qiangGang: true }); }
        else a = MJ.AI.decideResponse(this, q.seat, tile, { hu: true });
        if (a.type === 'hu') winners.push(q); else q.passHu = true;
      }
      if (winners.length) {
        await this.doRon(winners, p, tile, { qiangGang: true });
        return winners[winners.length - 1].seat;
      }
      this.removeTiles(p, tile, 1);
      const m = p.melds.find((x) => x.type === 'peng' && x.tile === tile);
      m.type = 'gang'; m.sub = 'ba';
      p.drawn = null;
      this.ui.fx('刮风', p.seat, 'gang');
      MJ.Audio.gang(false);
      this.log(`${p.name} 巴杠 ${MJ.name(tile)}（刮风），每家付 1 分`);
      this.payMany(others.map((q) => ({ from: q.seat, to: p.seat, amt: 1, reason: '刮风(巴杠)', kind: 'gang' })));
      this.ui.render();
      await this.delay(900);
      return null;
    }

    endRound() {
      this.phase = 'end';
      this.pending = null;
      const act = this.active();
      const cap = this.cfg.cap;
      const pays = [];
      if (act.length >= 2) {
        this.log('—— 流局，查花猪 / 查大叫 ——');
        const hz = act.filter((p) => MJ.hasQue(MJ.counts(p.hand), p.que));
        const non = act.filter((p) => !hz.includes(p));
        const capV = Math.pow(2, cap);
        hz.forEach((h) => { h.endInfo = '花猪'; non.forEach((q) => pays.push({ from: h.seat, to: q.seat, amt: capV, reason: '查花猪', kind: 'end' })); });
        const ting = non.map((p) => ({ p, best: MJ.maxTingValue(MJ.counts(p.hand), p.que, p.melds, cap) }));
        const yes = ting.filter((x) => x.best), no = ting.filter((x) => !x.best);
        yes.forEach((x) => (x.p.endInfo = `听牌(${x.best.name} ${x.best.fan}番)`));
        no.forEach((x) => { x.p.endInfo = '未听牌'; yes.forEach((y) => pays.push({ from: x.p.seat, to: y.p.seat, amt: y.best.value, reason: `查大叫(${y.best.name})`, kind: 'end' })); });
        // 退税：未听牌者退还本局杠钱
        for (const p of hz.concat(no.map((x) => x.p))) {
          for (const e of this.ledger) if (e.kind === 'gang' && e.to === p.seat && !e.refunded) {
            e.refunded = true;
            pays.push({ from: p.seat, to: e.from, amt: e.amt, reason: '退税(未听牌退杠钱)', kind: 'end' });
          }
        }
        this.payMany(pays);
      }
      if (this.firstWinner !== null) this.dealer = this.firstWinner;
      // 汇总
      const summary = this.players.map((p) => {
        const lines = new Map();
        for (const e of this.ledger) {
          if (e.to === p.seat) lines.set(e.reason, (lines.get(e.reason) || 0) + e.amt);
          if (e.from === p.seat) lines.set(e.reason, (lines.get(e.reason) || 0) - e.amt);
        }
        return { p, lines: [...lines.entries()], delta: p.delta };
      });
      this.saveScores();
      this.ui.render(true);
      return summary;
    }
  };
  MJ.AbortErr = AbortErr;
})();
