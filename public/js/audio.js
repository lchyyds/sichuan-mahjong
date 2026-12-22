/* 音效：Web Audio 拟真象牙麻将牌声 + 古筝回响背景乐 + iOS 全手势解锁 */
(function () {
  const MJ = window.MJ;
  const A = (MJ.Audio = {
    ctx: null, master: null, comp: null, sfx: null, music: null, echoIn: null,
    sfxOn: true, musicOn: true, voiceOn: true, bgmTimer: null,
    unlocked: false,
  });
  let noiseBuf = null;

  const BGM_GAIN = 0.24; // 清晰柔和，手机外放也能听见温暖古筝底乐

  // iOS 17+ 告诉 Safari 这是播放模式，即使实体静音拨片拨下也能正常发声
  function enablePlaybackSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
  }

  function playSilentUnlock() {
    if (!A.ctx) return;
    try {
      const buf = A.ctx.createBuffer(1, 1, A.ctx.sampleRate);
      const src = A.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(A.ctx.destination);
      src.start(0);
    } catch {}
  }

  function setupEchoBus() {
    const delay = A.ctx.createDelay(1.0);
    delay.delayTime.value = 0.34;
    const lp = A.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1450;
    const fb = A.ctx.createGain();
    fb.gain.value = 0.26;
    const wet = A.ctx.createGain();
    wet.gain.value = 0.28;
    delay.connect(lp);
    lp.connect(fb);
    fb.connect(delay);
    lp.connect(wet);
    wet.connect(A.music);
    return delay;
  }

  A.init = function () {
    enablePlaybackSession();
    if (A.ctx) {
      if (A.ctx.state !== 'running' && (A.musicOn || A.sfxOn)) {
        A.ctx.resume().catch(() => {});
      }
      if (A.musicOn && !A.bgmTimer) A.startBGM();
      return;
    }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    try {
      A.ctx = new C();
    } catch {
      return;
    }
    // 软压限器防止手机小扬声器叠加破音/失真
    A.comp = A.ctx.createDynamicsCompressor();
    A.comp.threshold.value = -14;
    A.comp.knee.value = 18;
    A.comp.ratio.value = 4;
    A.comp.attack.value = 0.003;
    A.comp.release.value = 0.14;
    A.comp.connect(A.ctx.destination);

    A.master = A.ctx.createGain();
    A.master.gain.value = 0.9;
    A.master.connect(A.comp);

    A.sfx = A.ctx.createGain();
    A.sfx.gain.value = A.sfxOn ? 1 : 0;
    A.sfx.connect(A.master);

    A.music = A.ctx.createGain();
    A.music.gain.value = A.musicOn ? BGM_GAIN : 0;
    A.music.connect(A.master);
    A.echoIn = setupEchoBus();

    const len = Math.floor(A.ctx.sampleRate * 0.6);
    noiseBuf = A.ctx.createBuffer(1, len, A.ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    playSilentUnlock();
    if (A.ctx.state !== 'running') A.ctx.resume().catch(() => {});
    if (A.musicOn) A.startBGM();
  };

  // 全局首次手势解锁（解决 iPhone Safari 点登录/建房/点空白后全程没声音）
  A.unlock = function () {
    enablePlaybackSession();
    if (!A.musicOn && !A.sfxOn) return;
    A.init();
    if (!A.ctx) return;
    if (!A.unlocked || A.ctx.state !== 'running') {
      playSilentUnlock();
      A.ctx.resume().then(() => {
        A.unlocked = true;
        if (A.musicOn && !A.bgmTimer) A.startBGM();
      }).catch(() => {});
    }
    if (A.musicOn && !A.bgmTimer) A.startBGM();
  };

  ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((ev) => {
    document.addEventListener(ev, A.unlock, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && A.ctx && (A.musicOn || A.sfxOn) && A.ctx.state !== 'running') {
      A.ctx.resume().catch(() => {});
    }
  });
  window.addEventListener('pageshow', () => {
    if (A.ctx && (A.musicOn || A.sfxOn) && A.ctx.state !== 'running') {
      A.ctx.resume().catch(() => {});
    }
  });

  function env(g, t, a, peak, dec) {
    const safePeak = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(safePeak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function noise(t, dur, freq, q, peak, type, dest, attack) {
    const s = A.ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = A.ctx.createBiquadFilter();
    f.type = type || 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = A.ctx.createGain();
    env(g, t, attack || 0.001, peak, dur);
    s.connect(f); f.connect(g); g.connect(dest || A.sfx);
    s.start(t, Math.random() * 0.25);
    s.stop(t + dur + 0.05);
    return f;
  }
  function tone(t, freq, dur, type, peak, dest, attack) {
    const o = A.ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    const g = A.ctx.createGain();
    env(g, t, attack || 0.002, peak, dur);
    o.connect(g); g.connect(dest || A.sfx);
    o.start(t);
    o.stop(t + dur + 0.06);
    return o;
  }
  const ok = () => A.ctx && A.ctx.state === 'running' && A.sfxOn;

  function clack(t, gainMul = 1, pitchMul = 1) {
    // 1. 象牙牌面硬撞击瞬态（极短、干脆、无拖尾噪声）
    noise(t, 0.016, (2950 + Math.random() * 480) * pitchMul, 3.6, 0.62 * gainMul, 'bandpass', A.sfx, 0.0008);
    // 2. 密胺/竹背清脆中高频共振（"咔"）
    noise(t, 0.024, (1480 + Math.random() * 200) * pitchMul, 4.2, 0.42 * gainMul, 'bandpass', A.sfx, 0.001);
    // 3. 呢绒桌面闷实木质底音（"哒"，无滑音激光感）
    tone(t, (370 + Math.random() * 45) * pitchMul, 0.028, 'sine', 0.26 * gainMul, A.sfx, 0.001);
    tone(t, (860 + Math.random() * 90) * pitchMul, 0.014, 'triangle', 0.14 * gainMul, A.sfx, 0.001);
  }

  // 出牌"咔哒"声：真实象牙牌落绒布 + 微小二次弹跳
  A.tile = function (strong) {
    if (!ok()) return;
    const t = A.ctx.currentTime + 0.003;
    const k = strong ? 1.18 : 0.96;
    const p = 0.96 + Math.random() * 0.08;
    clack(t, k, p);
    // 二次回弹微响（模拟麻将牌在绒布上落稳）
    clack(t + 0.019 + Math.random() * 0.006, k * 0.23, p * 1.07);
  };

  // 摸牌：轻柔触碰绒布 + 轻声一磕
  A.draw = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    noise(t, 0.028, 1950 + Math.random() * 300, 1.8, 0.16, 'bandpass', A.sfx, 0.004);
    tone(t + 0.016, 480 + Math.random() * 40, 0.016, 'sine', 0.06, A.sfx, 0.001);
  };

  // 选牌：清脆指尖轻扣牌面
  A.select = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    tone(t, 1920, 0.018, 'sine', 0.085, A.sfx, 0.001);
    noise(t, 0.011, 3400, 4.5, 0.14, 'bandpass', A.sfx, 0.0008);
  };

  // 按钮：温润木鱼轻点（去掉卡通冒泡滑音）
  A.button = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    tone(t, 760, 0.032, 'sine', 0.12, A.sfx, 0.0015);
    tone(t, 1140, 0.018, 'triangle', 0.04, A.sfx, 0.001);
  };

  // 倒计时轻叩
  A.tick = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    tone(t, 980, 0.032, 'triangle', 0.085, A.sfx, 0.001);
  };

  // 换牌轻掠声
  A.whoosh = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const f = noise(t, 0.24, 650, 1.4, 0.22, 'bandpass', A.sfx, 0.02);
    f.frequency.setValueAtTime(520, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + 0.2);
  };

  // 碰：两张牌干脆合扣 + 温和双音
  A.peng = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime + 0.003;
    clack(t, 1.05, 0.96);
    clack(t + 0.068, 1.15, 1.04);
    tone(t + 0.04, 523.25, 0.24, 'triangle', 0.12);
    tone(t + 0.11, 659.25, 0.28, 'triangle', 0.12);
  };

  // 杠：三连牌扣 + 柔和低鼓 + 刮风/下雨氛围
  A.gang = function (rain) {
    if (!ok()) return;
    const t = A.ctx.currentTime + 0.003;
    clack(t, 1.0, 0.94);
    clack(t + 0.058, 1.08, 1.0);
    clack(t + 0.118, 1.18, 1.08);
    // 低沉柔和闷鼓（不炸耳）
    const f = noise(t, 0.55, 160, 0.8, 0.42, 'lowpass');
    f.frequency.exponentialRampToValueAtTime(65, t + 0.5);
    tone(t, 82, 0.45, 'sine', 0.26, A.sfx, 0.006);
    if (rain) {
      for (let i = 0; i < 12; i++) {
        noise(t + 0.16 + Math.random() * 0.65, 0.018, 2800 + Math.random() * 2400, 4.5, 0.08);
      }
    } else {
      const w = noise(t + 0.05, 0.55, 800, 0.9, 0.18);
      w.frequency.linearRampToValueAtTime(340, t + 0.55);
    }
    [392, 523.25, 659.25].forEach((fr, i) => tone(t + 0.08 + i * 0.075, fr, 0.34, 'triangle', 0.12));
  };

  // 铜锣：圆润低频泛音
  A.gong = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    [130.8, 196, 261.6, 329.6, 392].forEach((fr, i) => {
      tone(t, fr * (1 + (Math.random() - 0.5) * 0.008), 1.8 - i * 0.22, 'sine', 0.2 / (i * 0.55 + 1), A.sfx, 0.012);
    });
    noise(t, 0.18, 720, 0.9, 0.2, 'bandpass', A.sfx, 0.008);
  };

  // 胡牌：铜锣 + 明亮五声上行拨弦（不刺耳）
  A.hu = function () {
    if (!ok()) return;
    A.gong();
    const t = A.ctx.currentTime + 0.12;
    [523.25, 587.33, 659.25, 783.99, 1046.5].forEach((fr, i) => {
      tone(t + i * 0.09, fr, 0.48, 'triangle', 0.16);
      tone(t + i * 0.09, fr * 2, 0.26, 'sine', 0.035);
    });
  };

  // 金币清脆落袋
  A.coins = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    for (let i = 0; i < 6; i++) {
      const f = 1760 + Math.random() * 680;
      tone(t + i * 0.065, f, 0.13, 'sine', 0.07);
      tone(t + i * 0.065, f * 1.5, 0.08, 'sine', 0.03);
    }
  };

  // 结算短乐句
  A.jingle = function (win) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const seq = win ? [523.25, 587.33, 659.25, 783.99, 1046.5] : [659.25, 587.33, 523.25, 440, 392];
    seq.forEach((fr, i) => tone(t + i * 0.125, fr, 0.42, 'triangle', 0.14));
    if (win) tone(t + seq.length * 0.125, 1046.5, 0.85, 'triangle', 0.12);
  };

  // 骰子：瓷碗里清脆滚动碰撞
  A.dice = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    let at = t;
    for (let i = 0; i < 6; i++) {
      const k = 0.72 - i * 0.06;
      const p = 1.15 + Math.random() * 0.28;
      noise(at, 0.016, 2600 * p, 4.2, 0.34 * k, 'bandpass', A.sfx, 0.0008);
      tone(at, 1320 * p, 0.014, 'sine', 0.09 * k, A.sfx, 0.0008);
      at += 0.055 + i * 0.014 + Math.random() * 0.022;
    }
  };

  // ===== 语音报牌 =====
  let zhVoice = null;
  function pickVoice() {
    if (!window.speechSynthesis) return;
    const vs = speechSynthesis.getVoices() || [];
    zhVoice =
      vs.find((v) => /zh[-_]CN/i.test(v.lang) && /Ting|Xiaoxiao|Yunxi|Huihui|Kangkang|Yaoyao|Meijia/i.test(v.name)) ||
      vs.find((v) => /zh[-_]CN/i.test(v.lang)) ||
      vs.find((v) => /^zh/i.test(v.lang)) ||
      null;
  }
  if (window.speechSynthesis) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }
  A.speak = function (text, pitch, interrupt) {
    if (!A.voiceOn || !window.speechSynthesis) return;
    try {
      if (interrupt) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      if (zhVoice) u.voice = zhVoice;
      u.rate = 1.18;
      u.pitch = pitch || 1;
      u.volume = 0.95;
      speechSynthesis.speak(u);
    } catch {}
  };

  // ===== 背景音乐：成都茶馆五声音阶古筝（温暖泛音 + 轻柔回响） =====
  const PENTA = [0, 2, 4, 7, 9];
  function noteFreq(deg, oct) {
    const idx = ((deg % 5) + 5) % 5;
    const o = Math.floor(deg / 5) + oct;
    return 261.63 * Math.pow(2, (PENTA[idx] + 12 * o) / 12) * 0.75; // G 宫调式
  }
  function pluck(t, f, dur, vol) {
    if (!A.ctx || !A.music) return;
    const o = A.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f * 1.007, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.022); // 真实拨弦微揉

    const o2 = A.ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f * 2.002, t);

    const g2 = A.ctx.createGain();
    g2.gain.value = 0.24;

    const lp = A.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(5200, f * 5.2), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(420, f * 1.35), t + dur);

    const g = A.ctx.createGain();
    env(g, t, 0.008, vol, dur);

    o.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    lp.connect(g);
    g.connect(A.music);
    if (A.echoIn) g.connect(A.echoIn);

    o.start(t); o2.start(t);
    o.stop(t + dur + 0.08); o2.stop(t + dur + 0.08);
  }
  const MOTIFS = [
    [0, 1, 2, 4, 3, 2, 1, -1],
    [2, 3, 4, 5, 4, 3, 2, -1],
    [4, 3, 2, 1, 2, -1, 0, -1],
    [5, 4, 3, 4, 2, 1, 0, -1],
    [1, 2, 4, 2, 1, 0, -1, -1],
    [3, 4, 5, 4, 2, -1, 1, -1],
  ];
  let bgmStep = 0, bgmNext = 0, motif = MOTIFS[0], bar = 0;
  A.startBGM = function () {
    if (!A.ctx || A.bgmTimer) return;
    bgmNext = A.ctx.currentTime + 0.12;
    bgmStep = 0;
    const beat = 60 / 74 / 2; // 舒缓茶馆八分音符
    A.bgmTimer = setInterval(() => {
      if (!A.ctx || !A.musicOn) return;
      if (A.ctx.state !== 'running') return;
      // 切回前台时防止一次补播一大堆音符
      if (bgmNext < A.ctx.currentTime - 0.5) bgmNext = A.ctx.currentTime + 0.08;
      while (bgmNext < A.ctx.currentTime + 0.35) {
        const i = bgmStep % 8;
        if (i === 0) {
          bar++;
          motif = MOTIFS[(bar + ((Math.random() * 2) | 0)) % MOTIFS.length];
        }
        const d = motif[i];
        if (d >= 0) pluck(bgmNext, noteFreq(d, 1), beat * 3.4, 0.28);
        if (i === 0 || i === 4) {
          pluck(bgmNext, noteFreq([0, 3, 2, 4][bar % 4], -1), beat * 6.5, 0.21);
        }
        if (i === 2 && d >= 0 && Math.random() < 0.42) {
          pluck(bgmNext + beat * 0.5, noteFreq(d + 2, 1), beat * 2.2, 0.11);
        }
        bgmNext += beat;
        bgmStep++;
      }
    }, 100);
  };
  A.stopBGM = function () {
    clearInterval(A.bgmTimer);
    A.bgmTimer = null;
  };
  A.setMusic = function (on, autoInit = false) {
    A.musicOn = !!on;
    if (A.music && A.ctx) {
      A.music.gain.cancelScheduledValues(A.ctx.currentTime);
      A.music.gain.setTargetAtTime(A.musicOn ? BGM_GAIN : 0, A.ctx.currentTime, 0.04);
    }
    if (A.musicOn) {
      if (autoInit || A.ctx) {
        A.init();
        if (A.ctx && A.ctx.state !== 'running') A.ctx.resume().catch(() => {});
        A.startBGM();
      }
    } else {
      A.stopBGM();
    }
  };
  A.setSfx = function (on) {
    A.sfxOn = !!on;
    if (A.sfx && A.ctx) {
      A.sfx.gain.cancelScheduledValues(A.ctx.currentTime);
      A.sfx.gain.setTargetAtTime(A.sfxOn ? 1 : 0, A.ctx.currentTime, 0.02);
    }
    if (!A.sfxOn && window.speechSynthesis) {
      try { speechSynthesis.cancel(); } catch {}
    }
  };
  A.setVoice = function (on) {
    A.voiceOn = !!on;
    if (!A.voiceOn && window.speechSynthesis) {
      try { speechSynthesis.cancel(); } catch {}
    }
  };
  A.setAllMuted = function (muted, autoInit = false) {
    if (muted) {
      A.setMusic(false);
      A.setSfx(false);
      A.setVoice(false);
    } else {
      A.setSfx(true);
      A.setVoice(true);
      A.setMusic(true, autoInit);
    }
  };
})();
