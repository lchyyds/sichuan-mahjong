/* 启动、大厅与顶部按钮 */
(function () {
  const MJ = window.MJ;
  const $ = (s) => document.querySelector(s);
  MJ.injectTileCSS();
  const ui = new MJ.UI();
  let game = null;

  const DEF = { levels: [3, 3, 3], hint: true, swap3: true, zimoJiaDi: true, voice: true, music: true, cap: 4, timeLimit: 0, speed: 'normal' };
  const cfg = Object.assign({}, DEF, JSON.parse(localStorage.getItem('scmj_cfg') || '{}'));

  // ===== 大厅 =====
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

  function syncTop() {
    const set = (k, on) => document.querySelector(`[data-top="${k}"]`).classList.toggle('on', on);
    set('hint', cfg.hint);
    set('auto', !!(game && game.auto));
    set('sfx', MJ.Audio.sfxOn);
    set('music', MJ.Audio.musicOn);
    ui.hintOpen = cfg.hint;
    ui.fit();
  }

  async function start() {
    readCfg();
    MJ.Audio.init();
    MJ.Audio.voiceOn = cfg.voice;
    MJ.Audio.setMusic(cfg.music);
    $('#lobby').classList.remove('show');
    game = new MJ.Game(cfg, ui);
    ui.attach(game);
    syncTop();
    try {
      while (true) {
        const sum = await game.playRound();
        const r = await ui.showSettlement(sum, game.roundNo);
        if (r === 'lobby') break;
      }
    } catch (e) {
      if (!(e instanceof MJ.AbortErr)) { console.error(e); alert('出错了：' + e.message); }
    }
    toLobby();
  }
  function toLobby() {
    if (game) game.abort();
    game = null;
    $('#modal').classList.remove('show');
    $('#lobby').classList.add('show');
  }

  $('#btnStart').onclick = () => { MJ.Audio.init(); MJ.Audio.button(); start(); };
  $('#btnReset').onclick = () => { localStorage.removeItem('scmj_scores'); ui.toast && alert('积分已清零'); };
  $('#btnRules').onclick = () => $('#rules').classList.add('show');
  $('#rulesClose').onclick = () => $('#rules').classList.remove('show');
  $('#rules').onclick = (e) => { if (e.target.id === 'rules') $('#rules').classList.remove('show'); };
  $('#hintClose').onclick = () => { cfg.hint = false; syncTop(); if (game) ui.render(); };

  $('#topbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-top]');
    if (!b) return;
    MJ.Audio.init();
    MJ.Audio.button();
    const k = b.dataset.top;
    if (k === 'lobby') { if (confirm('确定退出本局返回大厅？')) toLobby(); }
    else if (k === 'hint') {
      cfg.hint = !cfg.hint;
      localStorage.setItem('scmj_cfg', JSON.stringify(cfg));
      syncTop();
      if (game) { ui.render(); if (cfg.hint && game.pending && !game.auto) ui.runAdvisor(game.pending); }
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
        if (game) { ui.say(0, bt.textContent); MJ.Audio.speak(bt.textContent, 1.0, true); ui.log(`<b>我</b>：${bt.textContent}`); }
      };
    } else if (k === 'rules') $('#rules').classList.add('show');
  });
  syncTop();
  window.MJ_DEBUG = () => game;
})();
