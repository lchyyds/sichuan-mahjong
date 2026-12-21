/* 音效：Web Audio 合成牌声/特效/背景音乐 + 语音播报 */
(function () {
  const MJ = window.MJ;
  const A = (MJ.Audio = {
    ctx: null, master: null, sfx: null, music: null,
    sfxOn: true, musicOn: true, voiceOn: true, bgmTimer: null,
  });
  let noiseBuf = null;

  const BGM_GAIN = 0.085; // 柔和古筝底噪，不喧宾夺主

  A.init = function () {
    if (A.ctx) {
      if (A.ctx.state === 'suspended' && (A.musicOn || A.sfxOn)) A.ctx.resume().catch(() => {});
      return;
    }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    A.ctx = new C();
    A.master = A.ctx.createGain(); A.master.gain.value = 0.85; A.master.connect(A.ctx.destination);
    A.sfx = A.ctx.createGain(); A.sfx.gain.value = A.sfxOn ? 1 : 0; A.sfx.connect(A.master);
    A.music = A.ctx.createGain(); A.music.gain.value = A.musicOn ? BGM_GAIN : 0; A.music.connect(A.master);
    const len = A.ctx.sampleRate * 0.5;
    noiseBuf = A.ctx.createBuffer(1, len, A.ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    if (A.musicOn) A.startBGM();
  };

  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function noise(t, dur, freq, q, peak, type, dest) {
    const s = A.ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = A.ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = A.ctx.createGain(); env(g, t, 0.002, peak, dur);
    s.connect(f); f.connect(g); g.connect(dest || A.sfx);
    s.start(t); s.stop(t + dur + 0.05);
    return f;
  }
  function tone(t, freq, dur, type, peak, dest, attack) {
    const o = A.ctx.createOscillator(); o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    const g = A.ctx.createGain(); env(g, t, attack || 0.004, peak, dur);
    o.connect(g); g.connect(dest || A.sfx);
    o.start(t); o.stop(t + dur + 0.1);
    return o;
  }
  const ok = () => A.ctx && A.sfxOn;

  // 出牌"啪"声：硬物碰撞
  A.tile = function (strong) {
    if (!ok()) return;
    const t = A.ctx.currentTime + 0.005;
    const k = strong ? 1.3 : 1;
    noise(t, 0.05, 3200 + Math.random() * 500, 2.5, 0.9 * k);
    noise(t, 0.09, 1400 + Math.random() * 200, 3, 0.5 * k);
    const o = tone(t, 620, 0.05, 'triangle', 0.35 * k);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.05);
    tone(t + 0.012, 2600, 0.03, 'sine', 0.12 * k);
  };
  A.draw = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    noise(t, 0.04, 2500, 2, 0.25);
    noise(t + 0.03, 0.03, 3500, 3, 0.15);
  };
  A.select = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    tone(t, 1500, 0.04, 'sine', 0.15);
    noise(t, 0.02, 4000, 4, 0.12);
  };
  A.button = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const o = tone(t, 500, 0.12, 'sine', 0.3);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.08);
  };
  A.tick = function () {
    if (!ok()) return;
    tone(A.ctx.currentTime, 1200, 0.05, 'square', 0.06);
  };
  A.whoosh = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const f = noise(t, 0.35, 600, 1.2, 0.45);
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(3500, t + 0.3);
  };
  A.peng = function () {
    if (!ok()) return;
    A.whoosh();
    const t = A.ctx.currentTime + 0.05;
    tone(t, 523, 0.25, 'triangle', 0.25); tone(t + 0.08, 784, 0.3, 'triangle', 0.25);
  };
  A.gang = function (rain) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    // 低沉雷声
    const f = noise(t, 1.0, 180, 0.7, 0.9, 'lowpass');
    f.frequency.exponentialRampToValueAtTime(60, t + 0.9);
    tone(t, 70, 0.8, 'sine', 0.5);
    if (rain) for (let i = 0; i < 18; i++) noise(t + 0.2 + Math.random() * 0.8, 0.02, 3000 + Math.random() * 3000, 5, 0.12);
    else { const w = noise(t + 0.05, 0.9, 900, 0.6, 0.35); w.frequency.linearRampToValueAtTime(300, t + 0.9); }
    [392, 523, 659].forEach((fr, i) => tone(t + 0.1 + i * 0.07, fr, 0.4, 'triangle', 0.2));
  };
  A.gong = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    [110, 164.8, 221, 277, 349, 440].forEach((fr, i) => tone(t, fr * (1 + Math.random() * 0.01), 2.4 - i * 0.25, 'sine', 0.3 / (i * 0.5 + 1), A.sfx, 0.01));
    noise(t, 0.3, 900, 0.8, 0.4);
  };
  A.hu = function () {
    if (!ok()) return;
    A.gong();
    const t = A.ctx.currentTime + 0.15;
    [523, 659, 784, 1047, 1319].forEach((fr, i) => { tone(t + i * 0.09, fr, 0.5, 'triangle', 0.25); tone(t + i * 0.09, fr * 2, 0.3, 'sine', 0.06); });
    for (let i = 0; i < 12; i++) tone(t + 0.5 + i * 0.05, 1800 + Math.random() * 2400, 0.15, 'sine', 0.05);
  };
  A.coins = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    for (let i = 0; i < 8; i++) { tone(t + i * 0.06, 2000 + Math.random() * 900, 0.12, 'sine', 0.1); tone(t + i * 0.06, 3200 + Math.random() * 900, 0.08, 'sine', 0.05); }
  };
  A.jingle = function (win) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const seq = win ? [523, 587, 659, 784, 880, 1047] : [659, 587, 523, 440, 392];
    seq.forEach((fr, i) => tone(t + i * 0.13, fr, 0.4, 'triangle', 0.22));
    if (win) tone(t + seq.length * 0.13, 1047, 1.0, 'triangle', 0.2);
  };
  A.dice = function () {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    for (let i = 0; i < 7; i++) noise(t + i * 0.07 + Math.random() * 0.03, 0.03, 2500 + Math.random() * 2000, 3, 0.35);
  };

  // ===== 语音 =====
  let zhVoice = null;
  function pickVoice() {
    if (!window.speechSynthesis) return;
    const vs = speechSynthesis.getVoices();
    zhVoice = vs.find((v) => /zh[-_]CN/i.test(v.lang) && /Xiaoxiao|Yunxi|Huihui|Kangkang|Yaoyao|Ting/i.test(v.name)) || vs.find((v) => /zh[-_]CN/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
  }
  if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  A.speak = function (text, pitch, interrupt) {
    if (!A.voiceOn || !window.speechSynthesis) return;
    try {
      if (interrupt) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      if (zhVoice) u.voice = zhVoice;
      u.rate = 1.25; u.pitch = pitch || 1; u.volume = 1;
      speechSynthesis.speak(u);
    } catch (e) {}
  };

  // ===== 背景音乐：五声音阶 古筝风 =====
  const PENTA = [0, 2, 4, 7, 9];
  function noteFreq(deg, oct) {
    const idx = ((deg % 5) + 5) % 5;
    const o = Math.floor(deg / 5) + oct;
    return 261.63 * Math.pow(2, (PENTA[idx] + 12 * o) / 12) * 0.75 * 1.0; // 基于 G 调附近
  }
  function pluck(t, f, dur, vol) {
    const o = A.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const o2 = A.ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.005;
    const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(f * 6, t); lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + dur);
    const g = A.ctx.createGain(); env(g, t, 0.005, vol, dur);
    const g2 = A.ctx.createGain(); g2.gain.value = 0.3;
    o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(A.music);
    o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
  }
  const MOTIFS = [
    [0, 1, 2, 4, 3, 2, 1, -1], [2, 3, 4, 5, 4, 3, 2, -1], [4, 3, 2, 1, 2, -1, 0, -1],
    [5, 4, 3, 4, 2, 1, 0, -1], [1, 2, 4, 2, 1, 0, -1, -1], [3, 4, 5, 7, 6, 5, 4, -1],
  ];
  let bgmStep = 0, bgmNext = 0, motif = MOTIFS[0], bar = 0;
  A.startBGM = function () {
    if (!A.ctx || A.bgmTimer) return;
    bgmNext = A.ctx.currentTime + 0.2;
    bgmStep = 0;
    const beat = 60 / 84 / 2; // 八分音符
    A.bgmTimer = setInterval(() => {
      if (!A.ctx || !A.musicOn) return;
      while (bgmNext < A.ctx.currentTime + 0.3) {
        const i = bgmStep % 8;
        if (i === 0) { bar++; motif = MOTIFS[(Math.random() * MOTIFS.length) | 0]; }
        const d = motif[i];
        if (d >= 0) pluck(bgmNext, noteFreq(d, 1), beat * 3, 0.24);
        if (i === 0 || i === 4) pluck(bgmNext, noteFreq([0, 3, 2, 4][bar % 4], -1), beat * 6, 0.17);
        if (i === 2 && Math.random() < 0.5) pluck(bgmNext, noteFreq(d + 2, 1), beat * 2, 0.09);
        bgmNext += beat;
        bgmStep++;
      }
    }, 100);
  };
  A.stopBGM = function () { clearInterval(A.bgmTimer); A.bgmTimer = null; };
  A.setMusic = function (on, autoInit = false) {
    A.musicOn = !!on;
    if (A.music && A.ctx) {
      A.music.gain.cancelScheduledValues(A.ctx.currentTime);
      A.music.gain.setTargetAtTime(A.musicOn ? BGM_GAIN : 0, A.ctx.currentTime, 0.03);
    }
    if (A.musicOn) {
      if (autoInit || A.ctx) { A.init(); A.startBGM(); }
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
