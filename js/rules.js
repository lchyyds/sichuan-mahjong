/* 规则核心：向听数、胡牌判定、番型计算、听牌 */
(function () {
  const MJ = window.MJ;
  const P5 = [1, 5, 25, 125, 625, 3125, 15625, 78125, 390625];
  const memo = new Map();

  function pareto(list) {
    const out = [];
    for (const x of list) {
      let dom = false;
      for (let j = 0; j < out.length; j++) {
        const y = out[j];
        if (y[0] >= x[0] && y[1] >= x[1] && y[2] >= x[2] && y[3] <= x[3]) { dom = true; break; }
      }
      if (dom) continue;
      for (let j = out.length - 1; j >= 0; j--) {
        const y = out[j];
        if (x[0] >= y[0] && x[1] >= y[1] && x[2] >= y[2] && x[3] <= y[3]) out.splice(j, 1);
      }
      out.push(x);
    }
    return out;
  }

  // 单门花色分解：返回 [面子数, 对子数, 搭子数, 四张孤张数] 的帕累托集合
  function opts(key, fourMask) {
    if (key === 0) return [[0, 0, 0, 0]];
    const mkey = key * 512 + fourMask;
    let r = memo.get(mkey);
    if (r) return r;
    const a = new Array(9);
    let k = key;
    for (let j = 0; j < 9; j++) { a[j] = k % 5; k = (k / 5) | 0; }
    let i = 0;
    while (a[i] === 0) i++;
    const v = a[i];
    const is4 = (fourMask >> i) & 1;
    const ki = P5[i];
    const k1 = i < 8 ? P5[i + 1] : 0;
    const k2 = i < 7 ? P5[i + 2] : 0;
    const a1 = i < 8 ? a[i + 1] : 0;
    const a2 = i < 7 ? a[i + 2] : 0;
    const res = [];
    const heads = [[0, 0]];
    if (v >= 3) heads.push([1, 0]);
    if (v >= 2) heads.push([0, 1]);
    for (let h = 0; h < heads.length; h++) {
      const kt = heads[h][0], kp = heads[h][1];
      const rem = v - 3 * kt - 2 * kp;
      const maxS = i < 7 ? Math.min(rem, a1, a2) : 0;
      for (let ks = 0; ks <= maxS; ks++) {
        const rem1 = rem - ks;
        const maxT1 = i < 8 ? Math.min(rem1, a1 - ks) : 0;
        for (let kt1 = 0; kt1 <= maxT1; kt1++) {
          const rem2 = rem1 - kt1;
          const maxT2 = i < 7 ? Math.min(rem2, a2 - ks) : 0;
          for (let kt2 = 0; kt2 <= maxT2; kt2++) {
            const left = rem2 - kt2;
            const dd = is4 && kp === 0 ? left : 0;
            const sub = key - v * ki - (ks + kt1) * k1 - (ks + kt2) * k2;
            const o = opts(sub, fourMask);
            const dm = kt + ks, dt = kt1 + kt2;
            for (let j = 0; j < o.length; j++) {
              res.push([o[j][0] + dm, o[j][1] + kp, o[j][2] + dt, o[j][3] + dd]);
            }
          }
        }
      }
    }
    r = pareto(res);
    memo.set(mkey, r);
    return r;
  }

  function evalStd(m, p, t, dead, G, N) {
    let best = 99;
    const mm = Math.min(m, G);
    const maxPair = p > 0 ? 1 : 0;
    for (let up = 0; up <= maxPair; up++) {
      const tt = t + p - up;
      const tu = Math.min(tt, G - mm);
      let sh = 2 * G - 2 * mm - tu - up;
      const singles = N - 3 * mm - 2 * tu - 2 * up;
      const meldNeed = G - mm - tu;
      const pairNeed = up ? 0 : 1;
      const d = Math.min(dead, Math.max(0, singles));
      const liveSingles = Math.max(0, singles - d);
      const remMeldNeed = Math.max(0, meldNeed - d);
      const deficit = remMeldNeed + pairNeed - liveSingles;
      if (deficit > 0) sh += deficit;
      if (sh < best) best = sh;
    }
    return best;
  }

  const _lists = [[], [], []];
  /**
   * 向听数：-1 = 已胡；0 = 听牌；n = 还差 n 步听牌
   * c: 27 长度计数数组, que: 缺门(0/1/2，-1 表示未定), exposed: 已碰/杠的副露数
   */
  function shanten(c, que, exposed) {
    const G = 4 - exposed;
    let N = 0, ns = 0, pairs = 0;
    for (let s = 0; s < 3; s++) {
      if (s === que) continue;
      const off = s * 9;
      let key = 0, n = 0, fm = 0;
      for (let i = 0; i < 9; i++) {
        const v = c[off + i];
        if (v) { key += v * P5[i]; n += v; pairs += v >> 1; if (v === 4) fm |= 1 << i; }
      }
      if (n) { N += n; _lists[ns++] = opts(key, fm); }
    }
    let best = 99;
    if (ns === 0) best = evalStd(0, 0, 0, 0, G, 0);
    else if (ns === 1) {
      const A = _lists[0];
      for (let i = 0; i < A.length; i++) { const v = evalStd(A[i][0], A[i][1], A[i][2], A[i][3], G, N); if (v < best) best = v; }
    } else if (ns === 2) {
      const A = _lists[0], B = _lists[1];
      for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
        const v = evalStd(A[i][0] + B[j][0], A[i][1] + B[j][1], A[i][2] + B[j][2], A[i][3] + B[j][3], G, N);
        if (v < best) best = v;
      }
    } else {
      const A = _lists[0], B = _lists[1], C = _lists[2];
      for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) for (let k = 0; k < C.length; k++) {
        const v = evalStd(A[i][0] + B[j][0] + C[k][0], A[i][1] + B[j][1] + C[k][1], A[i][2] + B[j][2] + C[k][2], A[i][3] + B[j][3] + C[k][3], G, N);
        if (v < best) best = v;
      }
    }
    if (exposed === 0) {
      // 七对（四张相同算两对，即龙七对）
      let s7;
      if (pairs >= 7) s7 = -1;
      else {
        s7 = 6 - pairs;
        const singles = N - 2 * pairs, need = 7 - pairs;
        if (need > singles) s7 += need - singles;
      }
      if (s7 < best) best = s7;
    }
    return best;
  }
  MJ.shanten = shanten;

  function hasQue(c, que) {
    if (que < 0) return false;
    for (let i = que * 9; i < que * 9 + 9; i++) if (c[i]) return true;
    return false;
  }
  MJ.hasQue = hasQue;
  MJ.isWin = (c, que, exposed) => !hasQue(c, que) && shanten(c, que, exposed) === -1;

  function waits(c, que, exposed) {
    const r = [];
    if (hasQue(c, que)) return r;
    for (let t = 0; t < 27; t++) {
      if (((t / 9) | 0) === que || c[t] >= 4) continue;
      c[t]++;
      if (shanten(c, que, exposed) === -1) r.push(t);
      c[t]--;
    }
    return r;
  }
  MJ.waits = waits;

  MJ.counts = function (arr) {
    const c = new Int8Array(27);
    for (const t of arr) c[t]++;
    return c;
  };

  function isDuiDui(c) {
    let pair = 0;
    for (let i = 0; i < 27; i++) {
      const v = c[i];
      if (v === 0 || v === 3) continue;
      if (v === 2) { pair++; continue; }
      return false;
    }
    return pair === 1;
  }
  function yaojiu(c, hasPair) {
    let i = 0;
    while (i < 27 && !c[i]) i++;
    if (i >= 27) return hasPair;
    const r = (i % 9) + 1;
    if (r === 1 || r === 9) {
      if (!hasPair && c[i] >= 2) { c[i] -= 2; const ok = yaojiu(c, true); c[i] += 2; if (ok) return true; }
      if (c[i] >= 3) { c[i] -= 3; const ok = yaojiu(c, hasPair); c[i] += 3; if (ok) return true; }
    }
    if ((r === 1 || r === 7) && c[i + 1] && c[i + 2]) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      const ok = yaojiu(c, hasPair);
      c[i]++; c[i + 1]++; c[i + 2]++;
      if (ok) return true;
    }
    return false;
  }

  /**
   * 计算番数。c: 胡牌时手牌计数(含胡的那张)，melds: 副露
   * ctx: {zimo, gangHua, gangPao, qiangGang, haidi, tianhu, dihu}
   */
  MJ.calcFan = function (c, melds, ctx, cap) {
    cap = cap || 4;
    ctx = ctx || {};
    const items = [];
    const all = Array.from(c);
    for (const m of melds) all[m.tile] += m.type === 'peng' ? 3 : 4;
    const suits = new Set();
    let gen = 0;
    for (let i = 0; i < 27; i++) {
      if (all[i]) suits.add((i / 9) | 0);
      if (all[i] === 4) gen++;
    }
    const qing = suits.size === 1;
    let total = 0;
    for (let i = 0; i < 27; i++) total += c[i];
    let qidui = melds.length === 0 && total === 14;
    if (qidui) for (let i = 0; i < 27; i++) if (c[i] % 2) { qidui = false; break; }
    if (qidui) {
      if (gen > 0) { items.push(['龙七对', 3]); gen--; } else items.push(['七对', 2]);
      if (gen > 0) items.push(['根×' + gen, gen]);
    } else {
      const dd = isDuiDui(c);
      let jiang = dd;
      if (jiang) for (let i = 0; i < 27; i++) if (all[i]) { const r = (i % 9) + 1; if (r !== 2 && r !== 5 && r !== 8) { jiang = false; break; } }
      if (jiang) items.push(['将对', 3]);
      else if (dd) items.push(['对对胡', 1]);
      if (melds.length === 4) items.push(['金钩钓', 1]);
      let yj = melds.every((m) => { const r = (m.tile % 9) + 1; return r === 1 || r === 9; });
      if (yj) yj = yaojiu(Array.from(c), false);
      if (yj) items.push(['带幺九', 2]);
      if (gen > 0) items.push(['根×' + gen, gen]);
    }
    if (qing) items.push(['清一色', 2]);
    if (ctx.gangHua) items.push(['杠上花', 1]);
    if (ctx.gangPao) items.push(['杠上炮', 1]);
    if (ctx.qiangGang) items.push(['抢杠胡', 1]);
    if (ctx.haidi) items.push([ctx.zimo ? '海底捞月' : '海底炮', 1]);
    let fan = items.reduce((s, x) => s + x[1], 0);
    if (ctx.tianhu) { items.unshift(['天胡', cap]); fan = cap; }
    else if (ctx.dihu) { items.unshift(['地胡', cap]); fan = cap; }
    if (!items.length) items.push(['平胡', 0]);
    const f = Math.min(fan, cap);
    return { fan: f, rawFan: fan, items, value: Math.pow(2, f), name: items.map((x) => x[0]).join(' ') };
  };

  // 听牌时最大可能番值（查大叫用）
  MJ.maxTingValue = function (c, que, melds, cap) {
    const ws = waits(c, que, melds.length);
    let best = null;
    for (const w of ws) {
      c[w]++;
      const f = MJ.calcFan(c, melds, {}, cap);
      c[w]--;
      if (!best || f.value > best.value) best = Object.assign({ tile: w }, f);
    }
    return best;
  };
})();
