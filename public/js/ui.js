/* 界面渲染与交互 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  const $ = (s) => document.querySelector(s);
  const pct = (x) => Math.round(x * 100) + '%';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const GEO = {
    river: [100, 128, 100, 128],
    perRow: [9, 6, 9, 6],
    hand: [250, 470, 252, 470],
  };
  const FXPOS = [[640, 470], [980, 320], [640, 175], [300, 320]];

  MJ.UI = class UI {
    constructor() {
      this.game = null;
      this.sel = -1;
      this.swapSel = [];
      this.selfPassed = false;
      this.hintMap = {};
      this.rec = null;
      this.logs = [];
      this.hintOpen = true;
      this.reveal = false;
      this.badgeMode = 'win';
      this.hoverTile = null;
      this.$stage = $('#stage');
      this.$seats = $('#seats');
      this.$av = $('#avatars');
      this.$act = $('#actions');
      this.$fx = $('#fx');
      this.$hintBody = $('#hintBody');
      this.$hintLog = $('#hintLog');
      this.$tenpai = $('#tenpaiPop');
      this.bind();
      window.addEventListener('resize', () => this.fit());
      window.addEventListener('orientationchange', () => setTimeout(() => this.fit(), 120));
      this.fit();
    }
    attach(game) { this.game = game; this.logs = []; this.$hintLog.innerHTML = ''; this.reveal = false; }

    fit() {
      document.body.classList.toggle('hint-closed', !this.hintOpen);
      const wrap = this.$stage.parentElement;
      const cs = getComputedStyle(wrap);
      const pt = parseFloat(cs.paddingTop) || 0;
      const pb = parseFloat(cs.paddingBottom) || 0;
      const r = wrap.getBoundingClientRect();
      const w = r.width || window.innerWidth;
      const h = Math.max(120, (r.height || window.innerHeight) - pt - pb);
      const s = Math.min(w / 1280, h / 720);
      this.$stage.style.top = pt + h / 2 + 'px';
      this.$stage.style.transform = `translate(-50%,-50%) scale(${s})`;
    }

    bind() {
      this.$seats.addEventListener('click', (e) => {
        const el = e.target.closest('.mine');
        if (!el || !this.game) return;
        this.onTileClick(+el.dataset.i, +el.dataset.t);
      });
      this.$seats.addEventListener('dblclick', (e) => {
        const el = e.target.closest('.mine');
        if (!el || !this.game) return;
        const pd = this.game.pending;
        if (pd && pd.kind === 'self' && pd.data.discardable.includes(+el.dataset.t)) this.discard(+el.dataset.t);
      });
      this.$act.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]');
        if (!b || !this.game) return;
        MJ.Audio.button();
        this.onAction(b.dataset.a, b.dataset.v);
      });
      // 悬停高亮同张牌 + 听牌预览
      this.$seats.addEventListener('mouseover', (e) => {
        const el = e.target.closest('.mine');
        if (!el || !this.game) return;
        const t = +el.dataset.t;
        if (this.hoverTile === t) return;
        this.hoverTile = t;
        this.highlightSame(t);
        this.renderTenpaiPop(t);
      });
      this.$seats.addEventListener('mouseleave', () => {
        this.hoverTile = null;
        this.highlightSame(this.sel >= 0 ? (this.myDisplay().tiles[this.sel] ?? null) : null);
        this.renderTenpaiPop(null);
      });
      // 向上拖动出牌
      let drag = null;
      this.$seats.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.mine');
        if (!el || !this.game || !this.game.pending || this.game.pending.kind !== 'self') return;
        const t = +el.dataset.t;
        if (!this.game.pending.data.discardable.includes(t)) return;
        drag = { y: e.clientY, t, el, moved: false };
      });
      window.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const dy = e.clientY - drag.y;
        if (dy < -18) { drag.moved = true; drag.el.style.transform = `translateY(${Math.max(-90, dy)}px)`; }
      });
      window.addEventListener('pointerup', (e) => {
        if (!drag) return;
        const d = drag; drag = null;
        d.el.style.transform = '';
        if (d.moved && e.clientY - d.y < -36 && this.game && this.game.pending && this.game.pending.kind === 'self') {
          this.discard(d.t);
        }
      });
      // 移动端「AI分析 / 战报」标签切换
      const hintEl = $('#hint');
      if (hintEl) {
        hintEl.querySelectorAll('[data-ht]').forEach((b) => {
          b.onclick = () => {
            const mode = b.dataset.ht;
            hintEl.classList.toggle('tab-log', mode === 'log');
            hintEl.querySelectorAll('[data-ht]').forEach((x) => x.classList.toggle('on', x === b));
          };
        });
      }
      // 牌底角标模式切换
      document.querySelectorAll('[data-bm]').forEach((b) => {
        b.onclick = () => {
          this.badgeMode = b.dataset.bm;
          document.querySelectorAll('[data-bm]').forEach((x) => x.classList.toggle('on', x === b));
          MJ.Audio.button();
          this.renderSeats();
        };
      });
      this.$hintBody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-tile]');
        if (!tr || !this.game || !this.game.pending || this.game.pending.kind !== 'self') return;
        const t = +tr.dataset.tile;
        const idx = this.myDisplay().tiles.lastIndexOf(t);
        if (idx >= 0) {
          this.sel = idx;
          MJ.Audio.select();
          this.renderSeats();
          this.highlightRow(t);
        }
      });
      document.addEventListener('keydown', (e) => {
        if (!this.game || !this.game.pending) return;
        const pd = this.game.pending;
        if (e.key === ' ' && pd.kind === 'respond') { e.preventDefault(); this.onAction('pass'); }
      });
    }

    discard(t) {
      if (this.game && this.game.pending && this.game.pending.kind === 'self' && this.hintMap && Object.keys(this.hintMap).length) {
        const g = MJ.Advisor.gradeMove(this.hintMap, t);
        if (g) {
          this.game.reviews = this.game.reviews || [];
          this.game.reviews.push(g);
          const lossStr = g.dWin > 0.005 ? ` (${-Math.round(g.dWin * 100)}%)` : '';
          this.gradeToast(`${g.emoji} ${g.label}${lossStr}`, g.cls);
          if (g.cls === 'bad' || g.cls === 'meh') {
            this.log(`<span class="rt-${g.cls}">${g.emoji}${g.label}</span>：打 ${MJ.inlineTile(t)}${MJ.name(t)}（胡率 ${pct(g.win)}），推荐 ${MJ.inlineTile(g.best)}${MJ.name(g.best)}（${pct(g.bestWin)}）`);
          }
        }
      }
      this.sel = -1;
      this.hoverTile = null;
      this.renderTenpaiPop(null);
      this.highlightSame(null);
      this.game.humanAct({ type: 'discard', tile: t });
    }

    onTileClick(i, t) {
      const g = this.game, pd = g.pending;
      if (g.players[0].won) return;
      if (pd && pd.kind === 'swap3') {
        const k = this.swapSel.indexOf(i);
        if (k >= 0) this.swapSel.splice(k, 1);
        else {
          const tiles = this.myDisplay().tiles;
          if (this.swapSel.length && suit(tiles[this.swapSel[0]]) !== suit(t)) this.swapSel = [];
          if (this.swapSel.length >= 3) this.swapSel.shift();
          this.swapSel.push(i);
        }
        MJ.Audio.select();
        this.renderSeats();
        this.renderActions();
        return;
      }
      if (pd && pd.kind === 'self') {
        if (!pd.data.discardable.includes(t)) { this.toast('必须先打完缺门的牌'); return; }
        if (this.sel === i) { this.discard(t); return; }
      }
      this.sel = this.sel === i ? -1 : i;
      MJ.Audio.select();
      this.renderSeats();
      this.highlightRow(t);
      this.highlightSame(this.sel >= 0 ? t : null);
      this.renderTenpaiPop(this.sel >= 0 ? t : null);
    }

    onAction(a, v) {
      const g = this.game, pd = g.pending;
      if (a === 'dq') { g.humanAct(+v); return; }
      if (!pd) return;
      if (pd.kind === 'swap3') {
        if (a === 'swapok' && this.swapSel.length === 3) {
          const tiles = this.myDisplay().tiles;
          g.humanAct(this.swapSel.map((i) => tiles[i]));
        } else if (a === 'swaprec' && this.rec && this.rec.tiles) {
          const tiles = this.myDisplay().tiles;
          const used = new Set();
          this.swapSel = this.rec.tiles.map((t) => { const i = tiles.findIndex((x, j) => x === t && !used.has(j)); used.add(i); return i; });
          this.renderSeats(); this.renderActions();
        }
        return;
      }
      if (pd.kind === 'self') {
        if (a === 'zimo') g.humanAct({ type: 'zimo' });
        else if (a === 'gang') {
          const gs = pd.data.gangs;
          if (gs.length === 1 || v !== undefined) g.humanAct(gs[v !== undefined ? +v : 0]);
          else { this.gangChoose = true; this.renderActions(); }
        } else if (a === 'pass') { this.selfPassed = true; this.renderActions(); }
        return;
      }
      if (pd.kind === 'respond') {
        if (a === 'hu') g.humanAct({ type: 'hu' });
        else if (a === 'gang') g.humanAct({ type: 'gang' });
        else if (a === 'peng') g.humanAct({ type: 'peng' });
        else if (a === 'pass') g.humanAct({ type: 'pass' });
      }
    }

    // ===== 等待玩家 =====
    onPending(pd) {
      this.sel = -1;
      this.swapSel = [];
      this.selfPassed = false;
      this.gangChoose = false;
      this.hintMap = {};
      this.rec = null;
      if (pd.kind === 'respond') MJ.Audio.select();
      this.render();
      if (this.game.cfg.hint && !this.game.auto) this.runAdvisor(pd);
    }
    onPendingDone() {
      this.hintMap = {};
      this.rec = null;
      this.gangChoose = false;
      this.renderActions();
      this.renderCompass();
      this.$hintBody.classList.add('stale');
    }

    async runAdvisor(pd) {
      const g = this.game;
      const id = pd.id;
      const stale = () => !g.pending || g.pending.id !== id;
      const body = this.$hintBody;
      body.classList.remove('stale');
      body.innerHTML = `<div class="calc"><div class="spin"></div>AI 正在推演各种打法…<span id="calcP"></span></div>`;
      await new Promise((r) => setTimeout(r, 30));
      if (stale()) return;
      let r = null;
      try {
        if (pd.kind === 'self') {
          r = await MJ.Advisor.analyzeSelf(g, 0, pd.data, stale, (i, n) => { const el = $('#calcP'); if (el) el.textContent = ` ${i}/${n}`; });
          if (r) this.rec = { action: r.action || 'discard', tile: r.best };
        } else if (pd.kind === 'respond') {
          r = await MJ.Advisor.analyzeRespond(g, 0, pd.data);
          if (r) this.rec = { action: r.action };
        } else if (pd.kind === 'dingque') {
          r = MJ.Advisor.analyzeDingque(g, 0);
          this.rec = { action: 'dq', suit: r.action };
        } else if (pd.kind === 'swap3') {
          r = MJ.Advisor.analyzeSwap(g, 0);
          this.rec = { action: 'swap', tiles: r.action };
        }
      } catch (e) { console.error(e); }
      if (!r || stale()) return;
      body.innerHTML = r.html;
      this.hintMap = r.tileMap || {};
      this.renderSeats();
      this.renderActions();
    }

    highlightSame(t) {
      this.$seats.querySelectorAll('.rt, .meld .tile').forEach((el) => {
        const hit = t !== null && el.querySelector(`.f${t}`) !== null;
        el.classList.toggle('samehl', hit);
      });
    }
    renderTenpaiPop(t) {
      if (!this.$tenpai) return;
      const g = this.game;
      if (!g || g.phase !== 'play' || g.players[0].won) { this.$tenpai.classList.remove('show'); return; }
      const p = g.players[0];
      let waits = null, label = '';
      if (t !== null && g.pending && g.pending.kind === 'self') {
        const hm = this.hintMap && this.hintMap[t];
        if (hm && hm.waitsDetail) { waits = hm.waitsDetail; label = `打 ${MJ.name(t)} 听`; }
        else if (g.pending.data.discardable.includes(t)) {
          const c = MJ.counts(p.hand);
          if (c[t] > 0) {
            c[t]--;
            const ws = MJ.waits(c, p.que, p.melds.length);
            if (ws.length) {
              const unseen = MJ.unseenFor(g, 0);
              waits = ws.map((w) => {
                c[w]++;
                const f = MJ.calcFan(c, p.melds, {}, g.cfg.cap);
                c[w]--;
                return { t: w, n: unseen[w], fan: f.fan, name: f.name };
              });
              label = `打 ${MJ.name(t)} 听`;
            }
          }
        }
      } else if (p.hand.length % 3 === 1) {
        const c = MJ.counts(p.hand);
        const ws = MJ.waits(c, p.que, p.melds.length);
        if (ws.length) {
          const unseen = MJ.unseenFor(g, 0);
          waits = ws.map((w) => {
            c[w]++;
            const f = MJ.calcFan(c, p.melds, {}, g.cfg.cap);
            c[w]--;
            return { t: w, n: unseen[w], fan: f.fan, name: f.name };
          });
          label = '当前听牌';
        }
      }
      if (!waits || !waits.length) { this.$tenpai.classList.remove('show'); return; }
      const total = waits.reduce((s, x) => s + x.n, 0);
      this.$tenpai.innerHTML = `<div class="tp-h"><b>${label}</b><span>剩 <b>${total}</b> 张</span></div>
        <div class="tp-list">${waits.map((x) => `<div class="tp-item ${x.n === 0 ? 'zero' : ''}">${MJ.tileHTML(x.t, 'mt')}<b>${x.n}张</b><em>${x.fan}番</em></div>`).join('')}</div>`;
      this.$tenpai.classList.add('show');
    }
    gradeToast(text, cls) {
      const el = document.createElement('div');
      el.className = `grade-toast gt-${cls}`;
      el.textContent = text;
      this.$stage.appendChild(el);
      setTimeout(() => el.remove(), 1400);
    }
    say(seat, text) {
      const box = this.$av.querySelector(`.av${seat}`);
      if (!box) return;
      const old = box.querySelector('.bubble');
      if (old) old.remove();
      const el = document.createElement('div');
      el.className = 'bubble';
      el.textContent = text;
      box.appendChild(el);
      setTimeout(() => el.remove(), 2200);
    }
    highlightRow(t) {
      this.$hintBody.querySelectorAll('.ctab tr').forEach((tr) => tr.classList.toggle('hl', tr.dataset.tile !== undefined && +tr.dataset.tile === t));
    }

    // ===== 渲染 =====
    render(reveal) {
      if (reveal !== undefined) this.reveal = reveal;
      if (!this.game) return;
      this.renderSeats();
      this.renderAvatars();
      this.renderCompass();
      this.renderActions();
      this.renderTenpaiPop(this.sel >= 0 ? (this.myDisplay().tiles[this.sel] ?? null) : null);
      if (this.game.phase === 'play') $('#banner').classList.remove('show');
    }

    myDisplay() {
      const p = this.game.players[0];
      const tiles = p.hand.slice();
      if (p.won) {
        const k = tiles.lastIndexOf(p.won.tile);
        if (k >= 0) tiles.splice(k, 1);
        const q = p.que;
        tiles.sort((a, b) => ((suit(a) === q) - (suit(b) === q)) || a - b);
        return { tiles, hasDrawn: false };
      }
      let drawn = null;
      if (p.drawn !== null && p.hand.length % 3 === 2) {
        const i = tiles.lastIndexOf(p.drawn);
        if (i >= 0) { tiles.splice(i, 1); drawn = p.drawn; }
      }
      const q = p.que;
      tiles.sort((a, b) => ((suit(a) === q) - (suit(b) === q)) || a - b);
      if (drawn !== null) tiles.push(drawn);
      return { tiles, hasDrawn: drawn !== null };
    }

    meldHTML(m, mine, reveal) {
      const cls = mine ? 'mt' : 'ot';
      let inner = '';
      if (m.type === 'peng') inner = [0, 1, 2].map(() => MJ.tileHTML(m.tile, cls)).join('');
      else if (m.sub === 'an') inner = (mine || reveal) ? MJ.backHTML(cls + ' flat') + MJ.tileHTML(m.tile, cls) + MJ.tileHTML(m.tile, cls) + MJ.backHTML(cls + ' flat') : [0, 1, 2, 3].map(() => MJ.backHTML(cls + ' flat')).join('');
      else inner = [0, 1, 2].map(() => MJ.tileHTML(m.tile, cls)).join('') + `<div class="gtop">${MJ.tileHTML(m.tile, cls)}</div>`;
      return `<div class="meld ${m.type === 'gang' && m.sub !== 'an' ? 'g4' : ''}">${inner}</div>`;
    }

    renderSeats() {
      const g = this.game;
      if (!g) return;
      const pd = g.pending;
      let html = '';
      for (let s = 0; s < 4; s++) {
        const p = g.players[s];
        const per = GEO.perRow[s];
        let river = '';
        p.river.forEach((t, i) => {
          const last = g.lastDiscard && g.lastDiscard.seat === s && i === p.river.length - 1;
          river += MJ.tileHTML(t, 'rt' + (last ? ' last' : ''));
        });
        let row = '';
        const showOpp = this.reveal && g.phase === 'end';
        p.melds.forEach((m) => (row += this.meldHTML(m, s === 0, showOpp)));
        if (s === 0) {
          const { tiles, hasDrawn } = this.myDisplay();
          const disc = pd && pd.kind === 'self' ? pd.data.discardable : null;
          const showHint = pd && pd.kind === 'self' && g.cfg.hint && !g.auto;
          tiles.forEach((t, i) => {
            const cls = ['mine'];
            if (hasDrawn && i === tiles.length - 1) cls.push('drawn');
            if (i === this.sel) cls.push('sel');
            if (this.swapSel.includes(i)) cls.push('sel', 'swap');
            if (suit(t) === p.que) cls.push('quet');
            if (disc && !disc.includes(t)) cls.push('dim');
            if (p.newTiles.includes(t)) cls.push('newt');
            if (p.won) cls.push('wonhand');
            let lab = '';
            const hm = showHint && this.hintMap[t];
            if (hm) {
              if (hm.rank === 0) cls.push('recbest');
              const bm = this.badgeMode || 'win';
              let txt = '';
              let bcls = hm.rank === 0 ? 'best' : hm.rank < 3 ? 'good' : '';
              if (bm === 'win') txt = `${hm.rank === 0 ? '荐 ' : ''}${pct(hm.win)}`;
              else if (bm === 'uke') txt = `${hm.rank === 0 ? '荐 ' : ''}${hm.uke}张`;
              else {
                const dl = MJ.dangerLabel(hm.danger);
                txt = `${pct(hm.danger)}`;
                bcls = 'dg-bg-' + dl[1];
              }
              if (hm.sh === 0 && bm !== 'danger') txt = `听·${txt}`;
              lab = `<b class="hl ${bcls}">${txt}</b>`;
            }
            row += `<div class="tile big ${cls.join(' ')}" data-i="${i}" data-t="${t}"><i class="face f${t}"></i>${lab}</div>`;
          });
          if (p.won) row += `<div class="hutile">${MJ.tileHTML(p.won.tile, 'mt')}<b>胡</b></div>`;
        } else {
          if (showOpp) {
            const ts = p.hand.slice().sort((a, b) => a - b);
            if (p.won) { const k = ts.indexOf(p.won.tile); if (k >= 0) ts.splice(k, 1); }
            ts.forEach((t) => (row += MJ.tileHTML(t, 'ot')));
            if (p.won) row += `<div class="hutile">${MJ.tileHTML(p.won.tile, 'ot')}<b>胡</b></div>`;
          } else if (p.won) {
            for (let k = 0; k < p.hand.length - 1; k++) row += MJ.backHTML('ot flat');
            row += `<div class="hutile">${MJ.tileHTML(p.won.tile, 'ot')}<b>胡</b></div>`;
          } else {
            const n = p.hand.length;
            const gap = p.drawn !== null && n % 3 === 2;
            for (let k = 0; k < n; k++) row += MJ.backHTML('stand' + (gap && k === n - 1 ? ' gapl' : ''));
          }
        }
        html += `<div class="seat seat${s}" style="transform:rotate(${-90 * s}deg)">
          <div class="river" style="top:${GEO.river[s]}px;width:${per * 32}px;left:${-per * 16}px">${river}</div>
          <div class="hrow" style="top:${GEO.hand[s]}px">${row}</div></div>`;
      }
      this.$seats.innerHTML = html;
    }

    renderAvatars() {
      const g = this.game;
      let h = '';
      g.players.forEach((p, s) => {
        const turn = g.phase === 'play' && g.turn === s && !p.won;
        const badge = s === 0 ? '' : (g.isOnline && p.isAI === false
          ? `<div class="lv ${p.online === false ? '' : 'lv-hu'}">${p.online === false ? '离线' : (p.auto ? '托管' : '牌友')}</div>`
          : `<div class="lv lv${p.level}">${MJ.AI.LEVELS[p.level]}</div>`);
        const micBadge = g.isOnline && !p.isAI && p.micOn ? '<i class="mic-dot">🎤</i>' : '';
        const speakCls = g.isOnline && p.speaking ? 'speaking' : '';
        h += `<div class="av av${s} ${turn ? 'turn' : ''} ${p.won ? 'won' : ''} ${speakCls}" title="${esc(p.bio || p.name)}">
          <div class="pic"><span class="emo">${p.emoji}</span><img src="${esc(p.avatar)}" onerror="this.remove()"></div>
          ${micBadge}
          ${g.dealer === s ? '<i class="zhuang">庄</i>' : ''}
          ${p.que >= 0 ? `<i class="que q${p.que}">${MJ.SUIT[p.que]}</i>` : g.phase === 'dingque' ? '<i class="que qx">?</i>' : ''}
          <div class="nm">${esc(p.name)}${s === 0 && g.auto ? '<small>托管</small>' : ''}</div>
          <div class="sc"><i class="coin-ico"></i>${p.score}</div>
          ${badge}
          ${p.won ? `<div class="stamp">${p.won.type === 'zimo' ? '自摸' : '胡'}<small>${p.won.fan.fan}番</small></div>` : ''}
          ${!p.won && p.passHu ? '<div class="passhu">过手胡</div>' : ''}
          <div class="floats"></div></div>`;
      });
      this.$av.innerHTML = h;
    }

    renderCompass() {
      const g = this.game;
      if (!g) return;
      const winds = ['东', '南', '西', '北'];
      let bars = '';
      for (let s = 0; s < 4; s++) {
        const on = g.phase === 'play' && g.turn === s;
        const w = winds[(s - g.dealer + 4) % 4];
        bars += `<div class="cb cb${s} ${on ? 'on' : ''}"><span>${w}</span></div>`;
      }
      const tl = g.timeLeft > 0 ? `<div class="timer ${g.timeLeft <= 5 ? 'warn' : ''}">${g.timeLeft}</div>` : '';
      $('#compass').innerHTML = `${bars}<div class="cmid"><div class="wl">${g.wall.length}</div><div class="wlt">剩余</div>${tl}</div>`;
    }

    renderActions() {
      const g = this.game, pd = g && g.pending;
      let h = '';
      const recA = this.rec && g.cfg.hint && !g.auto ? this.rec.action : null;
      const btn = (a, label, cls, v) => `<button class="abtn ${cls} ${recA === a ? 'recA' : ''}" data-a="${a}" ${v !== undefined ? `data-v="${v}"` : ''}>${label}${recA === a ? '<i class="rtag">推荐</i>' : ''}</button>`;
      if (pd && !g.auto) {
        if (pd.kind === 'self' && !this.selfPassed) {
          const d = pd.data;
          if (this.gangChoose) {
            h += `<div class="gchoose">${d.gangs.map((x, i) => `<div class="gopt" data-a="gang" data-v="${i}">${MJ.tileHTML(x.tile, 'mt')}<span>${x.type === 'angang' ? '暗杠' : '巴杠'}</span></div>`).join('')}</div>`;
          }
          if (d.gangs.length) h += btn('gang', '杠', 'b-gang');
          if (d.canZimo) h += btn('zimo', '胡', 'b-hu');
          if (d.canZimo || d.gangs.length) h += btn('pass', '过', 'b-pass');
        } else if (pd.kind === 'respond') {
          const d = pd.data;
          h += `<div class="rtile">${g.players[d.from].name}${d.qiangGang ? ' 巴杠' : ' 打出'}${MJ.tileHTML(d.tile, 'mt')}</div>`;
          if (d.opts.gang) h += btn('gang', '杠', 'b-gang');
          if (d.opts.peng) h += btn('peng', '碰', 'b-peng');
          if (d.opts.hu) h += btn('hu', '胡', 'b-hu');
          h += btn('pass', '过', 'b-pass');
        } else if (pd.kind === 'swap3') {
          h += `<button class="pill ${this.swapSel.length === 3 ? '' : 'disabled'}" data-a="swapok">确定换牌（${this.swapSel.length}/3）</button>`;
          if (g.cfg.hint) h += `<button class="pill ghost" data-a="swaprec">💡 用推荐</button>`;
        } else if (pd.kind === 'dingque') {
          const rs = this.rec && this.rec.suit;
          h += `<div class="dq">${[0, 1, 2].map((s) => `<button class="dqb dq${s} ${g.cfg.hint && rs === s ? 'recA' : ''}" data-a="dq" data-v="${s}">缺<b>${MJ.SUIT[s]}</b>${g.cfg.hint && rs === s ? '<i class="rtag">推荐</i>' : ''}</button>`).join('')}</div>`;
        }
      }
      this.$act.innerHTML = h;
      this.$act.className = pd && (pd.kind === 'dingque' || pd.kind === 'swap3') ? 'center' : '';
    }

    // ===== 特效 =====
    fx(text, seat, kind) {
      const [x, y] = FXPOS[seat];
      const el = document.createElement('div');
      el.className = `fxt fx-${kind}`;
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.innerHTML = `<span>${text}</span>`;
      this.$fx.appendChild(el);
      if (kind === 'hu') {
        for (let i = 0; i < 26; i++) {
          const c = document.createElement('i');
          c.className = 'spark';
          const a = Math.random() * Math.PI * 2, d = 80 + Math.random() * 160;
          c.style.setProperty('--dx', Math.cos(a) * d + 'px');
          c.style.setProperty('--dy', Math.sin(a) * d + 'px');
          c.style.background = ['#ffd84a', '#ff6b4a', '#fff3b0', '#ffae00'][i % 4];
          el.appendChild(c);
        }
      }
      setTimeout(() => el.remove(), 1500);
    }
    discardPreview(seat, t) {
      const [x, y] = FXPOS[seat];
      const el = document.createElement('div');
      el.className = 'dprev';
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.innerHTML = MJ.tileHTML(t, 'big');
      this.$fx.appendChild(el);
      setTimeout(() => el.remove(), 750);
    }
    floatScore(seat, v) {
      const box = this.$av.querySelector(`.av${seat} .floats`);
      if (!box) return;
      const el = document.createElement('div');
      el.className = 'fl ' + (v > 0 ? 'pos' : 'neg');
      el.textContent = (v > 0 ? '+' : '') + v;
      box.appendChild(el);
      setTimeout(() => el.remove(), 1800);
      setTimeout(() => this.renderAvatars(), 1850);
    }
    banner(text, ms) {
      const b = $('#banner');
      b.textContent = text;
      b.classList.add('show');
      clearTimeout(this._bt);
      if (ms) this._bt = setTimeout(() => b.classList.remove('show'), ms);
    }
    toast(t) {
      const el = document.createElement('div');
      el.className = 'toast';
      el.textContent = t;
      this.$stage.appendChild(el);
      setTimeout(() => el.remove(), 1500);
    }
    log(t) {
      const el = document.createElement('div');
      el.innerHTML = t;
      this.$hintLog.prepend(el);
      while (this.$hintLog.children.length > 80) this.$hintLog.lastChild.remove();
    }

    // ===== 结算 =====
    showSettlement(summary, roundNo, opts) {
      opts = opts || {};
      return new Promise((resolve) => {
        const me = summary[0];
        const g = this.game;
        let rows = '';
        summary.forEach(({ p, lines, delta }) => {
          let st = p.won ? `<b class="gold">${p.won.type === 'zimo' ? '自摸' : '胡牌'}</b> ${p.won.fan.name} <b>${p.won.fan.fan}番</b>` : p.endInfo ? p.endInfo : '—';
          const hand = p.hand.slice().sort((a, b) => a - b);
          if (p.won) { const k = hand.indexOf(p.won.tile); if (k >= 0) hand.splice(k, 1); }
          const tiles = p.melds.map((m) => `<span class="sm">${[0, 1, 2].concat(m.type === 'gang' ? [3] : []).map(() => MJ.inlineTile(m.tile)).join('')}</span>`).join('') +
            `<span class="sm">${hand.map((t) => MJ.inlineTile(t)).join('')}</span>` + (p.won ? `<span class="sm hu">${MJ.inlineTile(p.won.tile)}</span>` : '');
          rows += `<div class="srow ${p.seat === 0 ? 'me' : ''}">
            <div class="sav"><img src="${esc(p.avatar)}" onerror="this.remove()"><span>${esc(p.name)}</span></div>
            <div class="sinfo"><div>${st}</div><div class="stiles">${tiles}</div>
            <div class="slines">${lines.map(([r, v]) => `<span class="${v >= 0 ? 'pos' : 'neg'}">${r} ${v > 0 ? '+' : ''}${v}</span>`).join('')}</div></div>
            <div class="sdelta ${delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''}">${delta > 0 ? '+' : ''}${delta}<small>总 ${p.score}</small></div></div>`;
        });
        this.$hintBody.classList.remove('stale');
        this.$hintBody.innerHTML = `<div class="sec"><div class="sec-t">第 ${roundNo} 局复盘</div><ul>${summary.map(({ p, delta }) => `<li><b>${esc(p.name)}</b>：${p.won ? `${p.won.type === 'zimo' ? '自摸' : '胡牌'}（${p.won.fan.name} ${p.won.fan.fan}番）` : (p.endInfo || '未胡')}，本局 <b class="${delta > 0 ? 'green' : delta < 0 ? 'red' : ''}">${delta > 0 ? '+' : ''}${delta}</b>（总分 ${p.score}）</li>`).join('')}</ul></div>`;
        const m = $('#modal');
        const rvHTML = MJ.Advisor.swapSummaryHTML(g && g.reviews);
        const lobbyLabel = opts.lobbyLabel || '返回大厅';
        const nextLabel = opts.nextLabel || '继续下一局';
        const hideNext = !!opts.hideNext;
        m.innerHTML = `<div class="settle"><div class="stitle ${me.delta >= 0 ? 'win' : 'lose'}">${me.delta > 0 ? '大吉大利 · 赢了！' : me.delta < 0 ? '再接再厉' : '平局'}</div>
          <div class="ssub">第 ${roundNo} 局结算${opts.subNote ? ' · ' + opts.subNote : ''}</div>${rvHTML}${rows}
          <div class="sbtns"><button class="pill ghost" id="sLobby">${lobbyLabel}</button>${hideNext ? '' : `<button class="pill" id="sNext">${nextLabel}</button>`}</div></div>`;
        m.classList.add('show');
        MJ.Audio.jingle(me.delta >= 0);
        const sn = $('#sNext');
        if (sn) sn.onclick = () => { MJ.Audio.button(); this.reveal = false; m.classList.remove('show'); resolve('next'); };
        $('#sLobby').onclick = () => { MJ.Audio.button(); this.reveal = false; m.classList.remove('show'); resolve('lobby'); };
      });
    }
  };
})();
