/* 启动、大厅、账号登录、好友房与顶部按钮 */
(function () {
  const MJ = window.MJ;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  MJ.injectTileCSS();
  const ui = new MJ.UI();
  let game = null;
  let pendingRoomAfterAuth = null;

  const DEF = { levels: [3, 3, 3], hint: false, hintDefOff: true, swap3: true, zimoJiaDi: true, voice: true, music: true, sfx: true, cap: 4, timeLimit: 0, speed: 'normal' };
  const cfg = Object.assign({}, DEF, JSON.parse(localStorage.getItem('scmj_cfg') || '{}'));
  if (!cfg.hintDefOff) {
    cfg.hint = false;
    cfg.hintDefOff = true;
    try { localStorage.setItem('scmj_cfg', JSON.stringify(cfg)); } catch {}
  }
  // 启动时立即同步音频状态，避免关闭后刷新又响起
  MJ.Audio.musicOn = !!cfg.music;
  MJ.Audio.sfxOn = cfg.sfx !== false;
  MJ.Audio.voiceOn = !!cfg.voice;

  function saveCfg() {
    try { localStorage.setItem('scmj_cfg', JSON.stringify(cfg)); } catch {}
  }

  function applyAudioState(autoInitMusic = false) {
    MJ.Audio.setSfx(cfg.sfx !== false);
    MJ.Audio.setVoice(!!cfg.voice);
    MJ.Audio.setMusic(!!cfg.music, autoInitMusic);
    saveCfg();
    syncSoundUI();
  }

  function syncSoundUI() {
    const sfxOn = cfg.sfx !== false;
    const musicOn = !!cfg.music;
    const voiceOn = !!cfg.voice;
    const allOff = !sfxOn && !musicOn && !voiceOn;

    // 同步单机勾选框
    if ($('#optMusic')) $('#optMusic').checked = musicOn;
    if ($('#optSfx')) $('#optSfx').checked = sfxOn;
    if ($('#optVoice')) $('#optVoice').checked = voiceOn;

    // 同步全局声音弹窗
    if ($('#spMusic')) $('#spMusic').checked = musicOn;
    if ($('#spSfx')) $('#spSfx').checked = sfxOn;
    if ($('#spVoice')) $('#spVoice').checked = voiceOn;
    const ma = $('#spMuteAll');
    if (ma) {
      ma.textContent = allOff ? '🔊 恢复默认声音' : '🔇 一键全部静音';
      ma.classList.toggle('is-muted', allOff);
    }

    // 同步大厅 & 好友房声音按钮
    const lobbyTxt = allOff ? '🔇 静音' : (!musicOn ? '🔊 无音乐' : '🔊 声音');
    ['#btnLobbySound', '#rmSound'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = lobbyTxt;
      el.classList.toggle('is-muted', allOff);
    });
    const b2 = $('#btnSound2');
    if (b2) b2.textContent = allOff ? '🔇 声音(已关)' : '🔊 声音设置';

    // 同步牌桌顶栏（图标和文字都随状态变化，手机一眼分清开关）
    const topSfx = $('#topSfx');
    if (topSfx) {
      const anyEffect = sfxOn || voiceOn;
      topSfx.classList.toggle('on', anyEffect);
      topSfx.classList.toggle('is-off', !anyEffect);
      topSfx.innerHTML = anyEffect ? '🔊<span class="tb-l">音效</span>' : '🔇<span class="tb-l">已静</span>';
    }
    const topMusic = $('#topMusic');
    if (topMusic) {
      topMusic.classList.toggle('on', musicOn);
      topMusic.classList.toggle('is-off', !musicOn);
      topMusic.innerHTML = musicOn ? '🎵<span class="tb-l">音乐</span>' : '🎶<span class="tb-l">关乐</span>';
    }
  }

  // ===== 大厅模式切换 =====
  function setMode(mode) {
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    $('#paneSolo').style.display = mode === 'solo' ? '' : 'none';
    if ($('#soloActions')) $('#soloActions').style.display = mode === 'solo' ? '' : 'none';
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
  const LAST_ROOM_KEY = 'scmj_last_room';
  function saveLastRoom(code) {
    try {
      if (code) localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ code, ts: Date.now() }));
      else localStorage.removeItem(LAST_ROOM_KEY);
    } catch {}
  }
  function renderRejoinBar() {
    const rb = $('#rejoinBar');
    if (!rb) return;
    if (!MJ.Auth.onlineAvailable || !MJ.Auth.user || (game && game.isOnline)) { rb.style.display = 'none'; return; }
    try {
      const d = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) || 'null');
      if (d && d.code && /^\d{4}$/.test(d.code) && Date.now() - (d.ts || 0) < 3 * 3600 * 1000) {
        rb.style.display = 'flex';
        rb.innerHTML = `<span>🀄 上次好友房 <b>${esc(d.code)}</b> 还在进行中</span><div><button class="ab-sm gold" id="rjGo">回到牌桌</button><button class="ab-sm" id="rjDrop">忽略</button></div>`;
        $('#rjGo').onclick = () => { MJ.Audio.button(); joinOnlineRoom(d.code); };
        $('#rjDrop').onclick = () => { saveLastRoom(null); renderRejoinBar(); };
        return;
      }
    } catch {}
    rb.style.display = 'none';
  }

  function renderAcctBar() {
    const bar = $('#acctBar');
    if (!MJ.Auth.onlineAvailable) {
      bar.innerHTML = `<span class="acct-off">单机模式 · 积分存于本地</span>`;
      renderRejoinBar();
      return;
    }
    const u = MJ.Auth.user;
    if (!u) {
      bar.innerHTML = `
        <span class="acct-off">未登录（登录后可联机 & 语音开黑）</span>
        <div class="acct-btns">
          <button class="ab-sm" id="abBoard">🏆 榜单</button>
          <button class="ab-sm gold" id="abLogin">登录 / 注册</button>
        </div>`;
      $('#abLogin').onclick = () => openAuth(loadSavedCred() ? 'login' : 'register');
      $('#abBoard').onclick = () => openBoard('rank');
      renderRejoinBar();
      return;
    }
    const rate = u.games ? Math.round((u.wins / u.games) * 100) : 0;
    bar.innerHTML = `
      <div class="acct-me" id="abProf" title="点击修改头像/昵称/简介" style="cursor:pointer">
        <img src="${esc(u.avatar)}" onerror="this.remove()">
        <div class="acct-info">
          <b>${esc(u.nickname)} <small class="edit-ico">✏️</small></b>
          <small>${u.bio ? esc(u.bio) + ' · ' : ''}<i class="coin-ico"></i>${u.score} · ${u.games}局 · 胜率 ${rate}%</small>
        </div>
      </div>
      <div class="acct-btns">
        ${u.isAdmin ? '<a class="ab-sm" href="/admin.html" title="管理员后台">后台</a>' : ''}
        <button class="ab-sm" id="abEdit">资料</button>
        <button class="ab-sm" id="abBoard">牌友榜</button>
        <button class="ab-sm" id="abLogout">退出</button>
      </div>`;
    $('#abProf').onclick = openProfile;
    $('#abEdit').onclick = openProfile;
    $('#abBoard').onclick = () => openBoard('rank');
    $('#abLogout').onclick = async () => { await MJ.Auth.logout(); saveLastRoom(null); renderAcctBar(); };
    renderRejoinBar();
  }

  // ===== 个人资料编辑（上传头像压缩 / 改昵称 / 改简介） =====
  let profAvatar = 'assets/avatar_player.jpg';
  function openProfile() {
    const u = MJ.Auth.user;
    if (!u) { openAuth('login'); return; }
    profAvatar = u.avatar || 'assets/avatar_player.jpg';
    $('#pAvPreview').src = profAvatar;
    $('#pNick').value = u.nickname || '';
    $('#pBio').value = u.bio || '';
    $('#profErr').textContent = '';
    document.querySelectorAll('#pAvPick img').forEach((x) => x.classList.toggle('on', x.dataset.av === profAvatar));
    $('#profileModal').classList.add('show');
  }
  $('#profClose').onclick = () => $('#profileModal').classList.remove('show');
  $('#profileModal').onclick = (e) => { if (e.target.id === 'profileModal') $('#profileModal').classList.remove('show'); };
  document.querySelectorAll('#pAvPick img').forEach((img) => {
    img.onclick = () => {
      profAvatar = img.dataset.av;
      $('#pAvPreview').src = profAvatar;
      document.querySelectorAll('#pAvPick img').forEach((x) => x.classList.toggle('on', x === img));
    };
  });
  $('#pAvFile').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        let url = canvas.toDataURL('image/jpeg', 0.78);
        if (url.length > 60000) url = canvas.toDataURL('image/jpeg', 0.55);
        profAvatar = url;
        $('#pAvPreview').src = url;
        document.querySelectorAll('#pAvPick img').forEach((x) => x.classList.remove('on'));
      };
      img.onerror = () => { $('#profErr').textContent = '图片读取失败，请换一张'; };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };
  $('#profForm').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = $('#profErr');
    const btn = $('#profSave');
    errEl.textContent = '';
    btn.disabled = true;
    try {
      const u = await MJ.Auth.updateProfile({
        nickname: $('#pNick').value.trim(),
        bio: $('#pBio').value.trim(),
        avatar: profAvatar,
      });
      if (game && game.isOnline) game.syncProfile(u);
      else if (game) { game.players[0].name = u.nickname; game.players[0].avatar = u.avatar; ui.renderAvatars(); }
      $('#profileModal').classList.remove('show');
      renderAcctBar();
      ui.toast && ui.toast('资料已保存！');
    } catch (err) {
      errEl.textContent = err.message || '保存失败';
    } finally {
      btn.disabled = false;
    }
  };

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
  $('#btnQuickReg').onclick = async () => {
    const btn = $('#btnQuickReg');
    const errEl = $('#authErr');
    errEl.textContent = '';
    btn.disabled = true;
    const prefix = ['牌友', '川娃', '雀神', '火锅', '熊猫', '茶客'][(Math.random() * 6) | 0];
    const avs = ['assets/avatar_player.jpg', 'assets/avatar_girl.jpg', 'assets/avatar_uncle.jpg', 'assets/avatar_panda.jpg'];
    try {
      let created = null, uname = '', pwd = '';
      for (let t = 0; t < 4 && !created; t++) {
        uname = prefix + (1000 + ((Math.random() * 9000) | 0));
        pwd = String(1000 + ((Math.random() * 9000) | 0));
        try {
          created = await MJ.Auth.register({ username: uname, password: pwd, nickname: uname, avatar: avs[(Math.random() * avs.length) | 0] });
        } catch (err) {
          if (!/已/.test(err.message || '')) throw err;
        }
      }
      if (!created) throw new Error('生成失败，请重试');
      saveCred(uname, pwd, true);
      $('#authModal').classList.remove('show');
      renderAcctBar();
      alert(`已为你一键创建账号！\n账号：${uname}\n密码：${pwd}\n（已自动记住在本机，以后直接点开即玩）`);
      const code = pendingRoomAfterAuth;
      pendingRoomAfterAuth = null;
      if (code === '__CREATE__') createAndJoinRoom();
      else if (code) joinOnlineRoom(code);
    } catch (err) {
      errEl.textContent = err.message || '创建失败';
    } finally {
      btn.disabled = false;
    }
  };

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
        if (!MJ.Auth.user) {
          body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">出于隐私保护，牌友榜仅向已登录玩家展示你和与你同桌对局过的牌友。<br><small style="opacity:.8">请先登录后查看</small></div>';
          return;
        }
        const list = await MJ.Auth.leaderboard();
        if (!list.length) { body.innerHTML = '<div style="text-align:center;padding:24px;color:#c9b98a">暂无数据，快去打一局吧！</div>'; return; }
        body.innerHTML = `<div style="font-size:11.5px;color:rgba(225,208,174,.74);text-align:center;margin:0 0 8px">隐私保护：仅展示你自己与同桌对局过的牌友</div>` +
          `<table class="btab"><tr><th>#</th><th>牌友</th><th>筹码</th><th>局数</th><th>胜率</th><th>最高番</th></tr>` +
          list.map((u, i) => {
            const rate = u.games ? Math.round((u.wins / u.games) * 100) : 0;
            return `<tr class="${i < 3 ? 'top' : ''} ${u.isMe ? 'me-row' : ''}"><td>${i + 1}</td><td><img class="mini-av" src="${esc(u.avatar)}" onerror="this.remove()"><span>${esc(u.nickname)}${u.isMe ? ' <em class="me-tag">我</em>' : ''}${u.bio ? `<small class="lb-bio">${esc(u.bio)}</small>` : ''}</span></td><td class="${u.score >= 1000 ? 'gold' : 'red'}">${u.score}</td><td>${u.games}</td><td>${rate}%</td><td>${u.bestFan}番</td></tr>`;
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
  $('#btnSound2').onclick = () => openSoundModal();
  function openSoundModal() {
    syncSoundUI();
    $('#soundModal').classList.add('show');
  }
  $('#btnLobbySound').onclick = openSoundModal;
  $('#rmSound').onclick = openSoundModal;
  $('#soundClose').onclick = () => $('#soundModal').classList.remove('show');
  $('#soundDone').onclick = () => $('#soundModal').classList.remove('show');
  $('#soundModal').onclick = (e) => { if (e.target.id === 'soundModal') $('#soundModal').classList.remove('show'); };
  $('#spMuteAll').onclick = () => {
    const allOff = !cfg.music && cfg.sfx === false && !cfg.voice;
    cfg.music = allOff;
    cfg.sfx = allOff;
    cfg.voice = allOff;
    applyAudioState(allOff);
    if (allOff) MJ.Audio.button();
  };
  $('#spMusic').onchange = () => { cfg.music = $('#spMusic').checked; applyAudioState(cfg.music); };
  $('#spSfx').onchange = () => {
    cfg.sfx = $('#spSfx').checked;
    applyAudioState(false);
    if (cfg.sfx) { MJ.Audio.init(); MJ.Audio.button(); }
  };
  $('#spVoice').onchange = () => {
    cfg.voice = $('#spVoice').checked;
    applyAudioState(false);
    if (cfg.voice) MJ.Audio.speak('已开启语音报牌', 1.0, true);
  };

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
  if ($('#optSfx')) $('#optSfx').checked = cfg.sfx !== false;
  $('#optMusic').checked = cfg.music;
  $('#optCap').value = cfg.cap;
  $('#optTime').value = cfg.timeLimit;
  $('#optSpeed').value = cfg.speed;
  showDesc();
  // 大厅勾选立即生效并保存
  $('#optMusic').onchange = () => { cfg.music = $('#optMusic').checked; applyAudioState(cfg.music); };
  if ($('#optSfx')) $('#optSfx').onchange = () => { cfg.sfx = $('#optSfx').checked; applyAudioState(false); if (cfg.sfx) { MJ.Audio.init(); MJ.Audio.button(); } };
  $('#optVoice').onchange = () => { cfg.voice = $('#optVoice').checked; applyAudioState(false); };

  function readCfg() {
    cfg.levels = [1, 2, 3].map((i) => +$('#lv' + i).value);
    cfg.hint = $('#optHint').checked;
    cfg.swap3 = $('#optSwap').checked;
    cfg.zimoJiaDi = $('#optJiadi').checked;
    cfg.voice = $('#optVoice').checked;
    cfg.sfx = $('#optSfx') ? $('#optSfx').checked : (cfg.sfx !== false);
    cfg.music = $('#optMusic').checked;
    cfg.cap = +$('#optCap').value;
    cfg.timeLimit = +$('#optTime').value;
    cfg.speed = $('#optSpeed').value;
    saveCfg();
  }

  const isCompactLandscape = () => window.matchMedia && window.matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
  let drawerOpen = false;

  function syncTop() {
    const set = (k, on) => document.querySelector(`[data-top="${k}"]`).classList.toggle('on', on);
    const compact = isCompactLandscape();
    const showPanel = compact ? drawerOpen : cfg.hint;
    set('hint', compact ? drawerOpen : cfg.hint);
    set('auto', !!(game && game.auto));
    syncSoundUI();
    const micBtn = $('#topMic');
    if (micBtn) {
      micBtn.style.display = game && game.isOnline ? '' : 'none';
      const micOn = !!(game && game.voice && game.voice.micOn);
      micBtn.classList.toggle('on', micOn);
      micBtn.innerHTML = micOn ? '🎤<span class="tb-l">开麦</span>' : '🎤<span class="tb-l">闭麦</span>';
    }
    ui.hintOpen = showPanel;
    ui.fit();
  }
  window.addEventListener('resize', () => { if (game) syncTop(); });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (game) syncTop(); else ui.fit(); }, 150));

  // ===== 单机启动 =====
  async function startSolo() {
    readCfg();
    applyAudioState(false);
    MJ.Audio.init();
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
  function showAppToast(msg) {
    const old = document.querySelector('.app-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'app-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2200);
  }
  async function copyTextSafe(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return true; } catch {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;font-size:16px;opacity:0;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) return true;
    } catch {}
    return false;
  }

  let joiningRoom = false;
  let joinTimer = null;
  let copyTimer = null;
  function setJoinBusy(busy, label) {
    joiningRoom = !!busy;
    clearTimeout(joinTimer);
    const bc = $('#btnCreateRoom');
    const bj = $('#btnJoinRoom');
    if (bc) {
      bc.disabled = joiningRoom;
      if (!joiningRoom) bc.textContent = '创建好友房';
      else if (label === 'create') bc.textContent = '正在创建…';
    }
    if (bj) {
      bj.disabled = joiningRoom;
      if (!joiningRoom) bj.textContent = '加入房间';
      else if (label === 'join') bj.textContent = '正在进入…';
    }
    if (joiningRoom) {
      joinTimer = setTimeout(() => setJoinBusy(false), 12000);
    }
  }

  async function createAndJoinRoom() {
    if (joiningRoom) return;
    if (!MJ.Auth.onlineAvailable) { alert('当前环境不支持联机，请部署到 Cloudflare Workers 后使用'); return; }
    if (!MJ.Auth.user) { pendingRoomAfterAuth = '__CREATE__'; openAuth('login'); return; }
    setJoinBusy(true, 'create');
    try {
      const code = await MJ.Auth.createRoom();
      joinOnlineRoom(code, true);
    } catch (e) {
      setJoinBusy(false);
      alert(e.message || '创建房间失败');
    }
  }

  function renderRoomLobby(st) {
    $('#rmCode').textContent = st.code;
    $('#roomModal').classList.add('show');
    const isHost = !!st.isHost;
    const seatsEl = $('#rmSeats');
    seatsEl.innerHTML = st.players.map((p) => {
      const isMe = p.seat === st.mySeat;
      const role = p.userId === st.hostId ? '👑 房主 · ' : '';
      const onlineBadge = p.online
        ? `<span class="rm-tag on">${role}在线</span>`
        : `<span class="rm-tag off">${role}离线</span>`;
      const kickBtn = isHost && !p.isAI && !p.online && st.phase === 'lobby'
        ? `<button type="button" class="rm-kick" data-rmkick="${p.seat}">移出</button>`
        : '';
      const tag = p.isAI
        ? (isHost
            ? `<select data-rmlv="${p.seat}">${MJ.AI.LEVELS.map((n, k) => `<option value="${k}" ${p.level === k ? 'selected' : ''}>AI · ${n}</option>`).join('')}</select>`
            : `<span class="rm-tag ai">AI · ${MJ.AI.LEVELS[p.level]}</span>`)
        : `${onlineBadge}${kickBtn}`;
      return `<div class="rm-seat ${p.isAI ? 'ai' : 'human'} ${isMe ? 'is-me' : ''} ${!p.isAI && !p.online ? 'is-off' : ''}">
        ${isMe ? '<i class="rm-me-badge">我</i>' : ''}
        <img src="${esc(p.avatar)}" onerror="this.remove()">
        <b>${esc(p.name)}${isMe ? ' (我)' : ''}</b>
        ${tag}
      </div>`;
    }).join('');
    seatsEl.querySelectorAll('[data-rmlv]').forEach((sel) => {
      sel.onchange = () => game && game.setSeatLevel(+sel.dataset.rmlv, +sel.value);
    });
    seatsEl.querySelectorAll('[data-rmkick]').forEach((btn) => {
      btn.onclick = () => game && game.send({ type: 'kick', seat: +btn.dataset.rmkick });
    });
    $('#rmSwap').checked = !!st.cfg.swap3;
    $('#rmJiadi').checked = !!st.cfg.zimoJiaDi;
    $('#rmAllowHint').checked = st.cfg.allowHint !== false;
    $('#rmCap').value = String(st.cfg.cap || 4);
    ['rmSwap', 'rmJiadi', 'rmAllowHint', 'rmCap'].forEach((id) => ($('#' + id).disabled = !isHost));
    $('#rmStart').style.display = isHost ? '' : 'none';
    const humans = st.players.filter((p) => !p.isAI).length;
    const onlineHumans = st.players.filter((p) => !p.isAI && p.online).length;
    $('#rmHint').textContent = isHost
      ? `当前真人在线 ${onlineHumans}/${humans}（其余空位 AI 补位，离线 10 秒自动释放座位）`
      : `当前真人在线 ${onlineHumans}/${humans}，等待房主开始…`;
  }

  function joinOnlineRoom(code, fromCreate = false) {
    if (joiningRoom && !fromCreate) return;
    code = String(code || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) { setJoinBusy(false); alert('请输入 4 位数字房号'); return; }
    if (!MJ.Auth.onlineAvailable) { setJoinBusy(false); alert('当前环境不支持联机'); return; }
    if (!MJ.Auth.user) { setJoinBusy(false); pendingRoomAfterAuth = code; openAuth('login'); return; }
    setJoinBusy(true, fromCreate ? 'create' : 'join');
    showAppToast(`正在进入房间 ${code}…`);
    applyAudioState(false);
    MJ.Audio.init();
    if (game) game.abort();
    saveLastRoom(code);
    history.replaceState(null, '', `?room=${code}`);
    game = new MJ.OnlineGame(code, ui, {
      getHint: () => cfg.hint,
      onVoiceState: (micOn) => {
        const rmMic = $('#rmMic');
        if (rmMic) {
          rmMic.textContent = micOn ? '🎤 已开麦' : '🎤 开麦';
          rmMic.classList.toggle('mic-on', micOn);
        }
        syncTop();
      },
      onHintAllowed: (allowed) => {
        if (!allowed && ui.hintOpen) { ui.hintOpen = false; ui.fit(); ui.$hintBody.innerHTML = '<div class="sec"><p>本房间已由房主关闭 <b>AI 提示器</b>（公平竞技模式）。</p></div>'; }
        else if (allowed && ui.hintOpen !== cfg.hint) { ui.hintOpen = cfg.hint; ui.fit(); }
      },
      onLobby: (st) => {
        setJoinBusy(false);
        $('#lobby').classList.add('show');
        $('#modal').classList.remove('show');
        renderRoomLobby(st);
      },
      onPlayStart: () => {
        setJoinBusy(false);
        $('#roomModal').classList.remove('show');
        $('#lobby').classList.remove('show');
        $('#modal').classList.remove('show');
        drawerOpen = false;
        ui.attach(game);
        syncTop();
      },
      onRoundEnd: async (summary, st) => {
        setJoinBusy(false);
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
      onStatus: (msg) => showAppToast(msg),
      onError: (msg) => { setJoinBusy(false); alert(msg); toLobby(true); },
      onAuthUpdate: () => renderAcctBar(),
      onChat: (item) => appendChatMsg(item),
      onChatHistory: (list) => renderChatHistory(list),
    });
    clearChatUI();
    ui.attach(game);
  }

  function extractRoomCode(raw) {
    const s = String(raw || '');
    const m = s.match(/room=(\d{4})/) || s.match(/(\d{4})/);
    return m ? m[1] : s.replace(/\D/g, '').slice(0, 4);
  }
  $('#btnCreateRoom').onclick = () => { MJ.Audio.button(); createAndJoinRoom(); };
  $('#btnJoinRoom').onclick = () => { MJ.Audio.button(); joinOnlineRoom(extractRoomCode($('#joinCode').value)); };
  $('#joinCode').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); MJ.Audio.button(); joinOnlineRoom(extractRoomCode($('#joinCode').value)); }
  });
  $('#joinCode').addEventListener('paste', (e) => {
    const txt = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const extracted = extractRoomCode(txt);
    if (extracted.length === 4) {
      e.preventDefault();
      $('#joinCode').value = extracted;
    }
  });
  $('#joinCode').addEventListener('input', () => {
    const raw = $('#joinCode').value;
    const cleaned = raw.length > 4 ? extractRoomCode(raw) : raw.replace(/\D/g, '').slice(0, 4);
    if (raw !== cleaned) $('#joinCode').value = cleaned;
  });
  $('#rmCopy').onclick = async () => {
    const code = String($('#rmCode').textContent || '').replace(/\D/g, '');
    if (code.length !== 4) { showAppToast('房间号尚未就绪，请稍等一秒再复制'); return; }
    const link = `${location.origin}/?room=${code}`;
    const btn = $('#rmCopy');
    const ok = await copyTextSafe(link);
    clearTimeout(copyTimer);
    if (ok) {
      btn.textContent = '✅ 已复制链接';
      showAppToast(`已复制邀请链接（房号 ${code}）`);
    } else {
      prompt('复制此链接发给好友：', link);
    }
    copyTimer = setTimeout(() => { btn.textContent = '📋 复制邀请链接'; }, 1800);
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
  $('#rmMic').onclick = async () => {
    if (!game || !game.isOnline) return;
    if (game.voice) game.voice.unlockAudio();
    const on = await game.toggleMic();
    $('#rmMic').textContent = on ? '🎤 已开麦' : '🎤 开麦';
    $('#rmMic').classList.toggle('mic-on', on);
  };
  $('#rmLeave').onclick = () => {
    MJ.Audio.button();
    setJoinBusy(false);
    $('#roomModal').classList.remove('show');
    if ($('#rmMic')) { $('#rmMic').textContent = '🎤 开麦'; $('#rmMic').classList.remove('mic-on'); }
    if (game && game.isOnline) game.leave(true);
    saveLastRoom(null);
    game = null;
    history.replaceState(null, '', location.pathname);
    renderAcctBar();
  };

  function toLobby(permanent = true) {
    setJoinBusy(false);
    if ($('#rmMic')) { $('#rmMic').textContent = '🎤 开麦'; $('#rmMic').classList.remove('mic-on'); }
    if (game) {
      if (game.isOnline) {
        game.leave(permanent);
        if (permanent) saveLastRoom(null);
      } else game.abort();
    }
    game = null;
    $('#exitModal').classList.remove('show');
    $('#roomModal').classList.remove('show');
    $('#modal').classList.remove('show');
    $('#lobby').classList.add('show');
    if (permanent) history.replaceState(null, '', location.pathname);
    syncTop();
    renderAcctBar();
  }
  $('#exStay').onclick = () => $('#exitModal').classList.remove('show');
  $('#exTemp').onclick = () => toLobby(false);
  $('#exPerm').onclick = () => toLobby(true);

  $('#btnStart').onclick = () => { MJ.Audio.init(); MJ.Audio.button(); startSolo(); };
  $('#btnReset').onclick = () => { localStorage.setItem('scmj_scores_v2', '[1000,1000,1000,1000]'); localStorage.removeItem('scmj_scores'); alert('本地单机筹码已重置为默认 1000'); };
  // ===== 局内 & 好友房自由文字聊天框 =====
  let chatHistory = [];
  function renderChatQuick() {
    const q = $('#chatQuick');
    if (!q) return;
    const phrases = MJ.BANTER ? MJ.BANTER.quick : ['巴适得板！', '安逸！', '搞快点哟~'];
    q.innerHTML = phrases.map((t) => `<button type="button">${esc(t)}</button>`).join('');
    q.onclick = (ev) => {
      const bt = ev.target.closest('button');
      if (!bt) return;
      sendChatText(bt.textContent);
    };
  }
  function clearChatUI() {
    chatHistory = [];
    const el = $('#chatMsgs');
    if (el) el.innerHTML = '<div class="chat-empty">打字或点下方短语即可和牌友畅聊~</div>';
    if ($('#chatDot')) $('#chatDot').style.display = 'none';
  }
  function renderChatHistory(list) {
    chatHistory = (list || []).slice(-50);
    const el = $('#chatMsgs');
    if (!el) return;
    if (!chatHistory.length) {
      el.innerHTML = '<div class="chat-empty">打字或点下方短语即可和牌友畅聊~</div>';
      return;
    }
    el.innerHTML = '';
    for (const m of chatHistory) {
      const row = document.createElement('div');
      row.className = 'cm-row' + (m.isMe ? ' me' : '');
      const nm = document.createElement('b');
      nm.textContent = (m.isMe ? '我' : (m.name || '牌友')) + '：';
      const tx = document.createElement('span');
      tx.textContent = m.text;
      row.appendChild(nm);
      row.appendChild(tx);
      el.appendChild(row);
    }
    el.scrollTop = el.scrollHeight;
  }
  function appendChatMsg(item) {
    const el = $('#chatMsgs');
    if (el && chatHistory.length === 0) el.innerHTML = '';
    chatHistory.push(item);
    if (chatHistory.length > 50) chatHistory.shift();
    if (el) {
      const row = document.createElement('div');
      row.className = 'cm-row' + (item.isMe ? ' me' : '');
      const nm = document.createElement('b');
      nm.textContent = (item.isMe ? '我' : (item.name || '牌友')) + '：';
      const tx = document.createElement('span');
      tx.textContent = item.text;
      row.appendChild(nm);
      row.appendChild(tx);
      el.appendChild(row);
      el.scrollTop = el.scrollHeight;
    }
    const pop = $('#chatPop');
    if (pop && !pop.classList.contains('show') && !item.isMe && $('#chatDot')) {
      $('#chatDot').style.display = '';
    }
  }
  function toggleChatBox(forceOpen) {
    const pop = $('#chatPop');
    if (!pop) return;
    const open = forceOpen !== undefined ? forceOpen : !pop.classList.contains('show');
    pop.classList.toggle('show', open);
    if (open) {
      renderChatQuick();
      if ($('#chatDot')) $('#chatDot').style.display = 'none';
      const el = $('#chatMsgs');
      if (el) el.scrollTop = el.scrollHeight;
      if (chatPos) clampChatPop();
      setTimeout(() => { try { if (!isTouchDevice()) $('#chatInput') && $('#chatInput').focus(); } catch {} }, 60);
    }
  }
  const isTouchDevice = () => window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  let chatPos = null;
  function clampChatPop() {
    const pop = $('#chatPop');
    if (!pop || !pop.classList.contains('show')) return;
    const r = pop.getBoundingClientRect();
    const minTop = 8;
    const maxLeft = Math.max(6, window.innerWidth - r.width - 6);
    const maxTop = Math.max(minTop, window.innerHeight - r.height - 6);
    const left = Math.max(6, Math.min(maxLeft, chatPos ? chatPos.left : r.left));
    const top = Math.max(minTop, Math.min(maxTop, chatPos ? chatPos.top : r.top));
    chatPos = { left, top };
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.right = 'auto';
    pop.style.bottom = 'auto';
  }
  function initChatDrag() {
    const pop = $('#chatPop');
    const head = pop && pop.querySelector('.chat-head');
    if (!pop || !head) return;
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = pop.getBoundingClientRect();
      drag = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top };
      try { head.setPointerCapture(e.pointerId); } catch {}
      pop.classList.add('dragging');
      e.preventDefault();
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      chatPos = { left: drag.ox + (e.clientX - drag.sx), top: drag.oy + (e.clientY - drag.sy) };
      clampChatPop();
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      try { head.releasePointerCapture(e.pointerId); } catch {}
      drag = null;
      pop.classList.remove('dragging');
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => { if (chatPos) clampChatPop(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { if (chatPos) clampChatPop(); }, 150));
  }
  initChatDrag();
  function sendChatText(raw) {
    const text = String(raw || '').trim().slice(0, 120);
    if (!text) return;
    if (game) {
      if (game.isOnline) {
        game.chat(text);
      } else {
        const myName = (game.players[0] && game.players[0].name) || '我';
        appendChatMsg({ name: myName, text, isMe: true, ts: Date.now() });
        ui.say(0, text);
        if (text.length <= 16) MJ.Audio.speak(text, 1.0, true);
        ui.log(`<b>我</b>：${esc(text)}`);
      }
    }
  }
  if ($('#chatClose')) $('#chatClose').onclick = () => toggleChatBox(false);
  if ($('#rmChatBtn')) $('#rmChatBtn').onclick = () => toggleChatBox();
  if ($('#chatForm')) {
    $('#chatForm').onsubmit = (e) => {
      e.preventDefault();
      const inp = $('#chatInput');
      if (!inp) return;
      sendChatText(inp.value);
      inp.value = '';
    };
  }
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
    const k = b.dataset.top;
    if (k === 'sfx') {
      const next = !(cfg.sfx !== false || cfg.voice);
      cfg.sfx = next;
      cfg.voice = next;
      applyAudioState(false);
      if (next) { MJ.Audio.init(); MJ.Audio.button(); }
      return;
    }
    if (k === 'music') {
      cfg.music = !cfg.music;
      applyAudioState(cfg.music);
      if (cfg.music) MJ.Audio.button();
      return;
    }
    MJ.Audio.init();
    MJ.Audio.button();
    if (k === 'lobby') {
      if (game && game.isOnline && game.phase !== 'lobby' && game.phase !== 'end') {
        $('#exitModal').classList.add('show');
      } else if (confirm('确定退出本局返回大厅？')) toLobby(true);
    } else if (k === 'mic') {
      if (game && game.isOnline) {
        if (game.voice) game.voice.unlockAudio();
        game.toggleMic().then(() => syncTop());
      }
    } else if (k === 'hint') {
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
        saveCfg();
      }
      syncTop();
      if (game) { ui.render(); if (ui.hintOpen && game.pending && !game.auto) ui.runAdvisor(game.pending); }
    } else if (k === 'auto') {
      if (game) { game.setAuto(!game.auto); ui.render(); }
      syncTop();
    } else if (k === 'chat') {
      toggleChatBox();
    } else if (k === 'rules') $('#rules').classList.add('show');
  });

  // ===== 全服实时在线人数心跳（匿名，零数据库写入） =====
  function getClientId() {
    try {
      let id = sessionStorage.getItem('scmj_cid');
      if (!id || id.length < 8) {
        id = (crypto && crypto.randomUUID ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2))).replace(/[^a-zA-Z0-9_-]/g, '');
        sessionStorage.setItem('scmj_cid', id);
      }
      return id;
    } catch {
      return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
  }
  const clientId = getClientId();
  function renderOnlineCount(n) {
    const num = Math.max(0, Number(n) || 0);
    const l = $('#lobbyOnline b');
    if (l) l.textContent = String(num);
    const t = $('#topOnline b');
    if (t) t.textContent = String(num);
    const r = $('#rmOnline b');
    if (r) r.textContent = String(num);
  }
  async function pingPresence() {
    if (location.protocol === 'file:') return;
    try {
      const res = await fetch(`/api/online?cid=${encodeURIComponent(clientId)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      if (d && typeof d.online === 'number') renderOnlineCount(d.online);
    } catch {}
  }
  pingPresence();
  setInterval(() => { if (!document.hidden) pingPresence(); }, 25000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pingPresence(); });
  window.addEventListener('pagehide', () => {
    try { navigator.sendBeacon && navigator.sendBeacon(`/api/online/leave?cid=${encodeURIComponent(clientId)}`); } catch {}
  });

  // ===== 规则番型真实麻将牌示例渲染 =====
  function renderFanTable() {
    const tb = $('#fanTableBody');
    if (!tb || !MJ.inlineTile) return;
    const grp = (arr) => `<span class="fg">${arr.map((t) => MJ.inlineTile(t)).join('')}</span>`;
    const rows = [
      ['平胡', '0 番', `${grp([0,1,2])}${grp([3,4,5])}${grp([10,11,12])}${grp([14,15,16])}${grp([17,17])}`, '普通 4 组顺/刻 + 1 对'],
      ['对对胡', '1 番', `${grp([0,0,0])}${grp([3,3,3])}${grp([15,15,15])}${grp([17,17,17])}${grp([1,1])}`, '4 组全是刻子/杠 + 1 对'],
      ['清一色', '2 番', `${grp([0,1,2])}${grp([3,4,5])}${grp([6,7,8])}${grp([1,1,1])}${grp([4,4])}`, '整副牌全部同一花色（万/条/筒）'],
      ['七对', '2 番', `${grp([0,0])}${grp([2,2])}${grp([5,5])}${grp([10,10])}${grp([12,12])}${grp([15,15])}${grp([17,17])}`, '7 个对子组成胡牌'],
      ['龙七对', '3 番', `${grp([1,1,1,1])}${grp([4,4])}${grp([11,11])}${grp([14,14])}${grp([16,16])}${grp([17,17])}`, '七对中含有 4 张相同（自带 1 根）'],
      ['带幺九', '2 番', `${grp([0,1,2])}${grp([6,7,8])}${grp([9,9,9])}${grp([15,16,17])}${grp([8,8])}`, '每组牌和将都带 1 或 9'],
      ['将对', '3 番', `${grp([1,1,1])}${grp([4,4,4])}${grp([10,10,10])}${grp([16,16,16])}${grp([13,13])}`, '对对胡且全由 2、5、8 组成'],
      ['金钩钓', '+1 番', `${grp([2,2,2])}${grp([5,5,5])}${grp([12,12,12])}${grp([16,16,16])}<span class="fg fg-hu">${MJ.inlineTile(6)}${MJ.inlineTile(6)}</span>`, '碰/杠满 4 组，手里单钓 1 张胡'],
      ['根', '+1 番/个', `${grp([4,4,4,4])}`, '手里或杠出 4 张相同的牌（可叠加）'],
      ['杠上花 / 杠上炮 / 抢杠胡 / 海底', '+1 番', '', '杠后补牌自摸 / 杠后打出点炮 / 抢别人巴杠 / 摸最后一张'],
      ['天胡 / 地胡', '封顶', '', '庄家起手自摸 / 闲家接庄家第一张或首摸自摸'],
    ];
    tb.innerHTML = rows.map(([name, fan, tiles, desc]) =>
      `<tr><td class="fn">${name}</td><td class="ff">${fan}</td><td class="ft">${tiles ? `<div class="ft-tiles">${tiles}</div>` : ''}<small class="ft-desc">${desc}</small></td></tr>`
    ).join('');
  }
  renderFanTable();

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
