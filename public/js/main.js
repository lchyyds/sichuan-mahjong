/* 启动、大厅、账号登录、好友房与顶部按钮 */
(function () {
  const MJ = window.MJ;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  MJ.injectTileCSS();
  const ui = new MJ.UI();
  let game = null;
  let pendingRoomAfterAuth = null;

  const DEF = { levels: [3, 3, 3], hint: true, swap3: true, zimoJiaDi: true, voice: true, music: true, cap: 4, timeLimit: 0, speed: 'normal' };
  const cfg = Object.assign({}, DEF, JSON.parse(localStorage.getItem('scmj_cfg') || '{}'));

  // ===== 大厅模式切换 =====
  function setMode(mode) {
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    $('#paneSolo').style.display = mode === 'solo' ? '' : 'none';
    $('#paneOnline').style.display = mode === 'online' ? '' : 'none';
    if (mode === 'online' && !MJ.Auth.onlineAvailable) {
      $('#onlineWarn').style.display = '';
      $('#onlineWarn').textContent = '当前是纯静态环境，联机功能需要部署到 Cloudflare Workers 版才能启用；单机模式可正常游玩。';
    } else {
      $('#onlineWarn').style.display = 'none';
    }
  }
  document.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { MJ.Audio.button(); setMode(b.dataset.mode); }));

  // ===== 账号栏渲染 =====
  function renderAcctBar() {
    const bar = $('#acctBar');
    if (!MJ.Auth.onlineAvailable) {
      bar.innerHTML = `<span class="acct-off">单机模式 · 积分存于本地</span>`;
      return;
    }
    const u = MJ.Auth.user;
    if (!u) {
      bar.innerHTML = `
        <span class="acct-off">未登录（登录后可联机 & 跨设备存战绩）</span>
        <div class="acct-btns">
          <button class="ab-sm" id="abBoard">🏆 榜单</button>
          <button class="ab-sm gold" id="abLogin">登录 / 注册</button>
        </div>`;
      $('#abLogin').onclick = () => openAuth('login');
      $('#abBoard').onclick = () => openBoard('rank');
      return;
    }
    const rate = u.games ? Math.round((u.wins / u.games) * 100) : 0;
    bar.innerHTML = `
      <div class="acct-me">
        <img src="${esc(u.avatar)}" onerror="this.remove()">
        <div class="acct-info">
          <b>${esc(u.nickname)}</b>
          <small>🪙 ${u.score} · ${u.games}局 · 胜率 ${rate}%</small>
        </div>
      </div>
      <div class="acct-btns">
        <button class="ab-sm" id="abBoard">🏆 榜单</button>
        <button class="ab-sm" id="abLogout">退出</button>
      </div>`;
    $('#abBoard').onclick = () => openBoard('rank');
    $('#abLogout').onclick = async () => { await MJ.Auth.logout(); renderAcctBar(); };
  }

  // ===== 登录 / 注册弹窗 =====
  const CRED_KEY = 'scmj_saved_cred';
  function loadSavedCred() {
    try {
      const raw = localStorage.getItem(CRED_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      return d && typeof d.username === 'string' ? d : null;
    } catch { return null; }
  }
  function saveCred(username, password, remember) {
    try {
      if (remember) localStorage.setItem(CRED_KEY, JSON.stringify({ username, password }));
      else localStorage.removeItem(CRED_KEY);
    } catch {}
  }

  let authMode = 'login';
  let selAvatar = 'assets/avatar_player.jpg';
  function openAuth(mode) {
    authMode = mode || 'login';
    document.querySelectorAll('[data-at]').forEach((b) => b.classList.toggle('on', b.dataset.at === authMode));
    $('#regExtra').style.display = authMode === 'register' ? '' : 'none';
    $('#aPass').setAttribute('autocomplete', authMode === 'register' ? 'new-password' : 'current-password');
    $('#authSubmit').textContent = authMode === 'register' ? '注册并登录' : '登 录';
    $('#authErr').textContent = '';
    if (authMode === 'login') {
      const saved = loadSavedCred();
      if (saved) {
        $('#aUser').value = saved.username || '';
        $('#aPass').value = saved.password || '';
        $('#aRemember').checked = true;
      } else {
        $('#aRemember').checked = true;
      }
    }
    $('#authModal').classList.add('show');
  }
  $('#aRemember').onchange = () => {
    if (!$('#aRemember').checked) {
      try { localStorage.removeItem(CRED_KEY); } catch {}
    }
  };
  document.querySelectorAll('[data-at]').forEach((b) => (b.onclick = () => openAuth(b.dataset.at)));
  $('#authClose').onclick = () => { pendingRoomAfterAuth = null; $('#authModal').classList.remove('show'); };
  $('#authSkip').onclick = () => { pendingRoomAfterAuth = null; $('#authModal').classList.remove('show'); };
  $('#authModal').onclick = (e) => { if (e.target.id === 'authModal') { pendingRoomAfterAuth = null; $('#authModal').classList.remove('show'); } };
  document.querySelectorAll('#aAvPick img').forEach((img) => {
    img.onclick = () => {
      selAvatar = img.dataset.av;
      document.querySelectorAll('#aAvPick img').forEach((x) => x.classList.toggle('on', x === img));
    };
  });
  $('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#authErr');
    const btn = $('#authSubmit');
    errEl.textContent = '';
    btn.disabled = true;
    try {
      const username = $('#aUser').value.trim();
      const password = $('#aPass').value;
      if (authMode === 'register') {
        const nickname = $('#aNick').value.trim() || username;
        await MJ.Auth.register({ username, password, nickname, avatar: selAvatar });
      } else {
        await MJ.Auth.login({ username, password });
      }
      saveCred(username, password, $('#aRemember').checked);
      $('#authModal').classList.remove('show');
      renderAcctBar();
      const code = pendingRoomAfterAuth;
      pendingRoomAfterAuth = null;
      if (code === '__CREATE__') createAndJoinRoom();
      else if (code) joinOnlineRoom(code);
    } catch (err) {
      errEl.textContent = err.message || '操作失败';
    } finally {
      btn.disabled = false;
    }
  };

  // ===== 排行榜 / 战绩弹窗 =====
  let boardTab = 'rank';
  async function openBoard(tab) {
    boardTab = tab || 'rank';
    document.querySelectorAll('[data-bt]').forEach((b) => b.classList.toggle('on', b.dataset.bt === boardTab));
    $('#boardModal').classList.add('show');
    const body = $('#boardBody');
    body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">加载中…</div>';
    if (!MJ.Auth.onlineAvailable) {
      body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">部署到 Cloudflare 后即可查看云端排行榜和战绩</div>';
      return;
    }
    try {
      if (boardTab === 'rank') {
        const list = await MJ.Auth.leaderboard();
        if (!list.length) { body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">暂无数据，快去打一局抢榜首吧！</div>'; return; }
        body.innerHTML = `<table class="btab"><tr><th>#</th><th>牌友</th><th>积分</th><th>局数</th><th>胜率</th><th>最高番</th></tr>` +
          list.map((u, i) => {
            const rate = u.games ? Math.round((u.wins / u.games) * 100) : 0;
            return `<tr class="${i < 3 ? 'top' : ''}"><td>${i + 1}</td><td><img class="mini-av" src="${esc(u.avatar)}" onerror="this.remove()">${esc(u.nickname)}</td><td class="${u.score >= 0 ? 'gold' : 'red'}">${u.score > 0 ? '+' : ''}${u.score}</td><td>${u.games}</td><td>${rate}%</td><td>${u.bestFan}番</td></tr>`;
          }).join('') + `</table>`;
      } else {
        if (!MJ.Auth.user) { body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">请先登录后查看我的战绩</div>'; return; }
        await MJ.Auth.refreshMe();
        const list = MJ.Auth.recent || [];
        if (!list.length) { body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">还没有战绩记录，快去开一局吧！</div>'; return; }
        body.innerHTML = `<table class="btab"><tr><th>模式</th><th>结果</th><th>番型</th><th>得分</th><th>复盘</th></tr>` +
          list.map((r) => `<tr><td>${r.mode === 'room' ? `好友房 ${esc(r.roomCode || '')}` : '单机'}</td><td class="${r.won ? 'green' : 'muted'}">${r.won ? '胡牌' : '未胡'}</td><td>${esc(r.fanName || '-')}</td><td class="${r.delta >= 0 ? 'gold' : 'red'}">${r.delta > 0 ? '+' : ''}${r.delta}</td><td>${esc(r.grade || '-')}</td></tr>`).join('') + `</table>`;
      }
    } catch (e) {
      body.innerHTML = `<div style="text-align:center;padding:24px;color:#ff8a80">${e.message}</div>`;
    }
  }
  document.querySelectorAll('[data-bt]').forEach((b) => (b.onclick = () => openBoard(b.dataset.bt)));
  $('#boardClose').onclick = () => $('#boardModal').classList.remove('show');
  $('#boardModal').onclick = (e) => { if (e.target.id === 'boardModal') $('#boardModal').classList.remove('show'); };
  $('#btnBoard2').onclick = () => openBoard('rank');

  // ===== 单机选项 =====
  ['lv1', 'lv2', 'lv3'].forEach((id, i) => {
    const s = $('#' + id);
    s.innerHTML = MJ.AI.LEVELS.map((n, k) => `<option value="${k}">${n}</option>`).join('');
    s.value = cfg.levels[i];
    s.onchange = showDesc;
  });
  function showDesc() {
    const lv = [1, 2, 3].map((i) => +$('#lv' + i).value);
    const uniq = [...new Set(lv)].sort();
    $('#lvDesc').innerHTML = uniq.map((k) => `<b>${MJ.AI.LEVELS[k]}</b>：${MJ.AI.LEVEL_DESC[k]}`).join('<br>');
    document.querySelectorAll('[data-preset]').forEach((b) => {
      const p = b.dataset.preset;
      b.classList.toggle('on', p === 'mix' ? lv.join() === '1,2,3' : lv.every((x) => x === +p));
    });
  }
  document.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
    const p = b.dataset.preset;
    const lv = p === 'mix' ? [1, 2, 3] : [+p, +p, +p];
    lv.forEach((v, i) => ($('#lv' + (i + 1)).value = v));
    showDesc();
  }));
  $('#optHint').checked = cfg.hint;
  $('#optSwap').checked = cfg.swap3;
  $('#optJiadi').checked = cfg.zimoJiaDi;
  $('#optVoice').checked = cfg.voice;
  $('#optMusic').checked = cfg.music;
  $('#optCap').value = cfg.cap;
  $('#optTime').value = cfg.timeLimit;
  $('#optSpeed').value = cfg.speed;
  showDesc();

  function readCfg() {
    cfg.levels = [1, 2, 3].map((i) => +$('#lv' + i).value);
    cfg.hint = $('#optHint').checked;
    cfg.swap3 = $('#optSwap').checked;
    cfg.zimoJiaDi = $('#optJiadi').checked;
    cfg.voice = $('#optVoice').checked;
    cfg.music = $('#optMusic').checked;
    cfg.cap = +$('#optCap').value;
    cfg.timeLimit = +$('#optTime').value;
    cfg.speed = $('#optSpeed').value;
    localStorage.setItem('scmj_cfg', JSON.stringify(cfg));
  }

  const isCompactLandscape = () => window.matchMedia && window.matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
  let drawerOpen = false;

  function syncTop() {
    const set = (k, on) => document.querySelector(`[data-top="${k}"]`).classList.toggle('on', on);
    const compact = isCompactLandscape();
    const showPanel = compact ? drawerOpen : cfg.hint;
    set('hint', compact ? drawerOpen : cfg.hint);
    set('auto', !!(game && game.auto));
    set('sfx', MJ.Audio.sfxOn);
    set('music', MJ.Audio.musicOn);
    ui.hintOpen = showPanel;
    ui.fit();
  }
  window.addEventListener('resize', () => { if (game) syncTop(); });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (game) syncTop(); else ui.fit(); }, 150));

  // ===== 单机启动 =====
  async function startSolo() {
    readCfg();
    MJ.Audio.init();
    MJ.Audio.voiceOn = cfg.voice;
    MJ.Audio.setMusic(cfg.music);
    $('#lobby').classList.remove('show');
    drawerOpen = false;
    game = new MJ.Game(cfg, ui);
    if (MJ.Auth.user) {
      game.players[0].name = MJ.Auth.user.nickname;
      game.players[0].avatar = MJ.Auth.user.avatar;
    }
    ui.attach(game);
    syncTop();
    try {
      while (true) {
        const sum = await game.playRound();
        if (MJ.Auth.user && MJ.Auth.onlineAvailable) {
          MJ.Auth.recordSolo(sum, game.roundNo, game.reviews).then(() => renderAcctBar());
        }
        const r = await ui.showSettlement(sum, game.roundNo, {
          subNote: MJ.Auth.user ? '已同步云端战绩' : '',
        });
        if (r === 'lobby') break;
      }
    } catch (e) {
      if (!(e instanceof MJ.AbortErr)) { console.error(e); alert('出错了：' + e.message); }
    }
    toLobby();
  }

  // ===== 联网好友房 =====
  async function createAndJoinRoom() {
    if (!MJ.Auth.onlineAvailable) { alert('当前环境不支持联机，请部署到 Cloudflare Workers 后使用'); return; }
    if (!MJ.Auth.user) { pendingRoomAfterAuth = '__CREATE__'; openAuth('login'); return; }
    try {
      const code = await MJ.Auth.createRoom();
      joinOnlineRoom(code);
    } catch (e) {
      alert(e.message || '创建房间失败');
    }
  }

  function renderRoomLobby(st) {
    $('#rmCode').textContent = st.code;
    $('#roomModal').classList.add('show');
    const isHost = !!st.isHost;
    const seatsEl = $('#rmSeats');
    seatsEl.innerHTML = st.players.map((p) => {
      const tag = p.isAI
        ? (isHost
            ? `<select data-rmlv="${p.seat}">${MJ.AI.LEVELS.map((n, k) => `<option value="${k}" ${p.level === k ? 'selected' : ''}>AI · ${n}</option>`).join('')}</select>`
            : `<span class="rm-tag ai">AI · ${MJ.AI.LEVELS[p.level]}</span>`)
        : `<span class="rm-tag ${p.online ? 'on' : 'off'}">${p.userId === st.hostId ? '👑 房主' : (p.online ? '在线' : '离线')}</span>`;
      return `<div class="rm-seat ${p.isAI ? 'ai' : 'human'}">
        <img src="${esc(p.avatar)}" onerror="this.remove()">
        <b>${esc(p.name)}</b>
        ${tag}
      </div>`;
    }).join('');
    seatsEl.querySelectorAll('[data-rmlv]').forEach((sel) => {
      sel.onchange = () => game && game.setSeatLevel(+sel.dataset.rmlv, +sel.value);
    });
    $('#rmSwap').checked = !!st.cfg.swap3;
    $('#rmJiadi').checked = !!st.cfg.zimoJiaDi;
    $('#rmAllowHint').checked = st.cfg.allowHint !== false;
    $('#rmCap').value = String(st.cfg.cap || 4);
    ['rmSwap', 'rmJiadi', 'rmAllowHint', 'rmCap'].forEach((id) => ($('#' + id).disabled = !isHost));
    $('#rmStart').style.display = isHost ? '' : 'none';
    const humans = st.players.filter((p) => !p.isAI).length;
    $('#rmHint').textContent = isHost
      ? `当前 ${humans}/4 名真人，其余座位由 AI 自动补位，随时可开局！`
      : `当前 ${humans}/4 名真人，等待房主开始…`;
  }

  function joinOnlineRoom(code) {
    code = String(code || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) { alert('请输入 4 位数字房号'); return; }
    if (!MJ.Auth.onlineAvailable) { alert('当前环境不支持联机'); return; }
    if (!MJ.Auth.user) { pendingRoomAfterAuth = code; openAuth('login'); return; }
    MJ.Audio.init();
    MJ.Audio.voiceOn = cfg.voice;
    MJ.Audio.setMusic(cfg.music);
    if (game) game.abort();
    history.replaceState(null, '', `?room=${code}`);
    game = new MJ.OnlineGame(code, ui, {
      getHint: () => cfg.hint,
      onHintAllowed: (allowed) => {
        if (!allowed && ui.hintOpen) { ui.hintOpen = false; ui.fit(); ui.$hintBody.innerHTML = '<div class="sec"><p>本房间已由房主关闭 <b>AI 提示器</b>（公平竞技模式）。</p></div>'; }
        else if (allowed && ui.hintOpen !== cfg.hint) { ui.hintOpen = cfg.hint; ui.fit(); }
      },
      onLobby: (st) => {
        $('#lobby').classList.add('show');
        $('#modal').classList.remove('show');
        renderRoomLobby(st);
      },
      onPlayStart: () => {
        $('#roomModal').classList.remove('show');
        $('#lobby').classList.remove('show');
        $('#modal').classList.remove('show');
        drawerOpen = false;
        ui.attach(game);
        syncTop();
      },
      onRoundEnd: async (summary, st) => {
        const r = await ui.showSettlement(summary, st.roundNo, {
          subNote: `好友房 ${st.code} · 战绩已同步云端`,
          lobbyLabel: '返回房间',
          nextLabel: st.isHost ? '再来一局' : '等待房主开局',
          hideNext: !st.isHost,
        });
        if (!game || !game.isOnline) return;
        if (r === 'next' && st.isHost) game.startGame();
        else if (r === 'lobby') {
          $('#lobby').classList.add('show');
          renderRoomLobby(game.state);
        }
      },
      onStatus: (msg) => ui.toast && ui.toast(msg),
      onError: (msg) => { alert(msg); toLobby(); },
      onAuthUpdate: () => renderAcctBar(),
    });
    ui.attach(game);
  }

  $('#btnCreateRoom').onclick = () => { MJ.Audio.button(); createAndJoinRoom(); };
  $('#btnJoinRoom').onclick = () => { MJ.Audio.button(); joinOnlineRoom($('#joinCode').value); };
  $('#rmCopy').onclick = async () => {
    const code = $('#rmCode').textContent;
    const link = `${location.origin}/?room=${code}`;
    try { await navigator.clipboard.writeText(link); $('#rmCopy').textContent = '✅ 已复制链接'; }
    catch { prompt('复制此链接发给好友：', link); }
    setTimeout(() => ($('#rmCopy').textContent = '📋 复制邀请链接'), 1800);
  };
  ['rmSwap', 'rmJiadi', 'rmAllowHint', 'rmCap'].forEach((id) => {
    $('#' + id).onchange = () => {
      if (game && game.isOnline) {
        game.setCfg({
          swap3: $('#rmSwap').checked,
          zimoJiaDi: $('#rmJiadi').checked,
          allowHint: $('#rmAllowHint').checked,
          cap: +$('#rmCap').value,
        });
      }
    };
  });
  $('#rmStart').onclick = () => { MJ.Audio.button(); if (game && game.isOnline) game.startGame(); };
  $('#rmLeave').onclick = () => {
    MJ.Audio.button();
    $('#roomModal').classList.remove('show');
    if (game && game.isOnline) game.leave();
    game = null;
    history.replaceState(null, '', location.pathname);
  };

  function toLobby() {
    if (game) {
      if (game.isOnline) game.leave();
      else game.abort();
    }
    game = null;
    $('#roomModal').classList.remove('show');
    $('#modal').classList.remove('show');
    $('#lobby').classList.add('show');
    history.replaceState(null, '', location.pathname);
    renderAcctBar();
  }

  $('#btnStart').onclick = () => { MJ.Audio.init(); MJ.Audio.button(); startSolo(); };
  $('#btnReset').onclick = () => { localStorage.removeItem('scmj_scores'); alert('本地单机积分已清零'); };
  $('#btnRules').onclick = () => $('#rules').classList.add('show');
  $('#btnRules2').onclick = () => $('#rules').classList.add('show');
  $('#rulesClose').onclick = () => $('#rules').classList.remove('show');
  $('#rules').onclick = (e) => { if (e.target.id === 'rules') $('#rules').classList.remove('show'); };
  $('#hintClose').onclick = () => {
    if (isCompactLandscape()) drawerOpen = false;
    else cfg.hint = false;
    syncTop();
    if (game) ui.render();
  };

  $('#topbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-top]');
    if (!b) return;
    MJ.Audio.init();
    MJ.Audio.button();
    const k = b.dataset.top;
    if (k === 'lobby') { if (confirm('确定退出本局返回大厅？')) toLobby(); }
    else if (k === 'hint') {
      if (game && game.isOnline && game.state && game.state.cfg && game.state.cfg.allowHint === false) {
        ui.toast && ui.toast('房主已关闭本房间 AI 提示器（公平局）');
        return;
      }
      if (isCompactLandscape()) {
        drawerOpen = !drawerOpen;
        if (drawerOpen) { cfg.hint = true; if (game) game.cfg.hint = true; }
      } else {
        cfg.hint = !cfg.hint;
        if (game) game.cfg.hint = cfg.hint;
        localStorage.setItem('scmj_cfg', JSON.stringify(cfg));
      }
      syncTop();
      if (game) { ui.render(); if (ui.hintOpen && game.pending && !game.auto) ui.runAdvisor(game.pending); }
    } else if (k === 'auto') {
      if (game) { game.setAuto(!game.auto); ui.render(); }
      syncTop();
    } else if (k === 'sfx') {
      MJ.Audio.sfxOn = !MJ.Audio.sfxOn;
      MJ.Audio.voiceOn = MJ.Audio.sfxOn && cfg.voice;
      syncTop();
    } else if (k === 'music') {
      MJ.Audio.setMusic(!MJ.Audio.musicOn);
      syncTop();
    } else if (k === 'chat') {
      const pop = $('#chatPop');
      if (pop.classList.contains('show')) { pop.classList.remove('show'); return; }
      const phrases = MJ.BANTER ? MJ.BANTER.quick : ['巴适得板！', '安逸！', '搞快点哟~'];
      pop.innerHTML = phrases.map((t) => `<button>${t}</button>`).join('');
      pop.classList.add('show');
      pop.onclick = (ev) => {
        const bt = ev.target.closest('button');
        if (!bt) return;
        pop.classList.remove('show');
        if (game) {
          if (game.isOnline) game.chat(bt.textContent);
          else { ui.say(0, bt.textContent); MJ.Audio.speak(bt.textContent, 1.0, true); ui.log(`<b>我</b>：${bt.textContent}`); }
        }
      };
    } else if (k === 'rules') $('#rules').classList.add('show');
  });

  // ===== 初始化：检查后端登录态 & 自动识别邀请链接 ?room=XXXX =====
  syncTop();
  renderAcctBar();
  MJ.Auth.check().then(() => {
    renderAcctBar();
    const roomCode = new URLSearchParams(location.search).get('room');
    if (roomCode && /^\d{4}$/.test(roomCode)) {
      setMode('online');
      $('#joinCode').value = roomCode;
      if (MJ.Auth.onlineAvailable) {
        if (MJ.Auth.user) joinOnlineRoom(roomCode);
        else { pendingRoomAfterAuth = roomCode; openAuth(loadSavedCred() ? 'login' : 'register'); }
      }
      return;
    }
    // 首次进入且未登录：先引导注册/登录
    if (MJ.Auth.onlineAvailable && !MJ.Auth.user) {
      openAuth(loadSavedCred() ? 'login' : 'register');
    }
  });
  window.MJ_DEBUG = () => game;
})();
