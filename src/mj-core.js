/* Auto-bundled server engine (ESM) from public/js/{rules,sim,ai}.js */
const window = {};
const SUIT = ["万", "条", "筒"];
const CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const MJ = (window.MJ = {
  SUIT,
  CN,
  suit: (t) => (t / 9) | 0,
  rank: (t) => (t % 9) + 1,
  name: (t) => (t === 9 ? "幺鸡" : (t % 9) + 1 + SUIT[(t / 9) | 0]),
  speakName: (t) => {
    if (t === 9) return "幺鸡";
    const s = (t / 9) | 0, r = t % 9;
    return (r === 1 ? "二" : CN[r]) + SUIT[s];
  },
});

// ===== rules.js =====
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


// ===== sim.js =====
/* 分析引擎：未见牌、进张、危险度、蒙特卡洛胡率模拟 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  MJ.RON_P = 0.55; // 他家打出的牌被我们点炮胡的折算概率（对手会避炮/需要的牌不会打出）

  // 从 seat 视角看到的未见牌数量（不含 seat 自己手牌，其余玩家暗杠不可见）
  MJ.unseenFor = function (game, seat) {
    const u = new Array(27).fill(4);
    const me = game.players[seat];
    for (const t of me.hand) u[t]--;
    for (const p of game.players) {
      for (const t of p.river) u[t]--;
      for (const m of p.melds) {
        if (m.type === 'gang' && m.sub === 'an' && p !== me) continue;
        u[m.tile] -= m.type === 'peng' ? 3 : 4;
      }
    }
    for (let t = 0; t < 27; t++) u[t] -= game.publicExtra[t] || 0;
    for (let t = 0; t < 27; t++) if (u[t] < 0) u[t] = 0;
    return u;
  };

  // 他家暗杠张数（每组暗杠占掉 4 张未知牌）
  MJ.hiddenKongCount = function (game, seat) {
    const me = game.players[seat];
    let n = 0;
    for (const p of game.players) {
      if (p === me) continue;
      for (const m of p.melds) if (m.type === 'gang' && m.sub === 'an') n++;
    }
    return n;
  };

  MJ.myDraws = function (game) {
    const A = game.players.filter((p) => !p.won).length || 1;
    return Math.max(0, Math.floor(game.wall.length / A));
  };

  // 进张：返回 {sh, list:[{t,n}], total, kinds}
  MJ.ukeire = function (c, que, exposed, unseen) {
    const sh = MJ.shanten(c, que, exposed);
    const list = [];
    let total = 0;
    for (let t = 0; t < 27; t++) {
      if (suit(t) === que || c[t] >= 4) continue;
      c[t]++;
      const s = MJ.shanten(c, que, exposed);
      c[t]--;
      if (s < sh) { list.push({ t, n: unseen[t] }); total += unseen[t]; }
    }
    return { sh, list, total, kinds: list.filter((x) => x.n > 0).length };
  };

  function keepVal(c, u) {
    const s = suit(u), r = u % 9;
    let v = c[u] * 4;
    if (r > 0) v += c[u - 1] * 2;
    if (r < 8) v += c[u + 1] * 2;
    if (r > 1) v += c[u - 2];
    if (r < 7) v += c[u + 2];
    if (r === 0 || r === 8) v -= 0.5;
    return v + s * 0.001;
  }
  MJ.keepVal = keepVal;

  function waitMask(c, que, exposed) {
    const m = new Uint8Array(27);
    let any = false;
    for (const w of MJ.waits(c, que, exposed)) { m[w] = 1; any = true; }
    return any ? m : null;
  }

  /**
   * 蒙特卡洛模拟：从当前 13 张(等效)手牌出发，随机抽取未来的牌
   * nDraws: 自己剩余摸牌次数; A: 在场人数(含自己); 每轮先看 A-1 张他家弃牌(可点炮)，再自己摸 1 张
   */
  MJ.simulate = function (c0, que, melds, unseen, nDraws, A, trials, cap, zimoJiaDi) {
    const pool = [];
    for (let t = 0; t < 27; t++) for (let k = 0; k < unseen[t]; k++) pool.push(t);
    const L = pool.length;
    const exposed = melds.length;
    const c = new Int8Array(27);
    let wins = 0, valSum = 0, fanSum = 0, zimoWins = 0, turnSum = 0;
    const need = Math.min(L, nDraws * A);
    const sh0 = MJ.shanten(c0, que, exposed);
    const w0 = sh0 === 0 ? waitMask(c0, que, exposed) : null;
    for (let tr = 0; tr < trials; tr++) {
      for (let i = 0; i < need; i++) {
        const j = i + ((Math.random() * (L - i)) | 0);
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      c.set(c0);
      let sh = sh0, w = w0, idx = 0, won = false, zimo = false, d = 0;
      for (d = 0; d < nDraws; d++) {
        for (let o = 0; o < A - 1 && idx < need; o++) {
          const t = pool[idx++];
          if (w && w[t] && Math.random() < MJ.RON_P) { c[t]++; won = true; break; }
        }
        if (won || idx >= need) break;
        const t = pool[idx++];
        c[t]++;
        if (que >= 0 && suit(t) === que) { c[t]--; continue; }
        if (MJ.hasQue(c, que)) {
          for (let u = que * 9; u < que * 9 + 9; u++) if (c[u]) { c[u]--; break; }
          sh = MJ.shanten(c, que, exposed);
          w = sh === 0 ? waitMask(c, que, exposed) : null;
          continue;
        }
        const s14 = MJ.shanten(c, que, exposed);
        if (s14 === -1) { won = true; zimo = true; break; }
        if (s14 < sh) {
          let best = -1, bs = 1e9;
          for (let u = 0; u < 27; u++) {
            if (!c[u]) continue;
            c[u]--;
            const s = MJ.shanten(c, que, exposed);
            if (s === s14) { const kv = keepVal(c, u); if (kv < bs) { bs = kv; best = u; } }
            c[u]++;
          }
          if (best < 0) best = t;
          c[best]--;
          sh = s14;
          w = sh === 0 ? waitMask(c, que, exposed) : null;
        } else c[t]--;
      }
      if (won) {
        wins++;
        turnSum += d + 1;
        const f = MJ.calcFan(c, melds, { zimo }, cap);
        fanSum += f.fan;
        let v = f.value;
        if (zimo) { v = (v + (zimoJiaDi ? 1 : 0)) * Math.max(1, A - 1); zimoWins++; }
        valSum += v;
      }
    }
    return {
      win: wins / trials,
      avgFan: wins ? fanSum / wins : 0,
      avgValue: wins ? valSum / wins : 0,
      zimoRate: wins ? zimoWins / wins : 0,
      avgTurn: wins ? turnSum / wins : 0,
      trials,
    };
  };

  // 快速近似胡率（高手 AI 用）：分步进张的动态规划
  MJ.estWin = function (sh, uke, N, U, A) {
    if (sh < 0) return 1;
    if (U <= 0 || N <= 0) return 0;
    const p = Math.min(0.95, uke / U);
    const pT0 = sh === 0 ? p : Math.min(p, 6 / U);
    const ronMul = 1 + MJ.RON_P * (A - 1);
    const pFinal = 1 - Math.pow(1 - pT0, ronMul);
    const steps = sh + 1;
    let dist = new Array(steps + 1).fill(0);
    dist[0] = 1;
    for (let d = 0; d < N; d++) {
      const nd = new Array(steps + 1).fill(0);
      nd[steps] = dist[steps];
      for (let k = 0; k < steps; k++) {
        const pk = k === steps - 1 ? pFinal : Math.max(0.02, p * Math.pow(0.85, k));
        nd[k] += dist[k] * (1 - pk);
        nd[k + 1] += dist[k] * pk;
      }
      dist = nd;
    }
    return dist[steps];
  };

  // ======== 读牌 / 危险度 ========
  MJ.tenpaiProb = function (game, j) {
    const p = game.players[j];
    if (p.won) return 0;
    const n = p.history.length;
    const nonQue = p.history.filter((t) => suit(t) !== p.que).length;
    let base = Math.max(0, (n - 3) * 0.08) + p.melds.length * 0.14;
    if (nonQue >= 4) base += 0.08;
    const recent = p.history.slice(-2);
    if (recent.some((t) => suit(t) === p.que)) base *= 0.32;
    // 牌墙越少越可能听牌
    if (game.wall.length < 24) base += 0.1;
    if (game.wall.length < 12) base += 0.12;
    return Math.min(0.95, base);
  };

  // 是否疑似碰碰胡 / 对对胡：返回 true/false
  MJ.duiduiSuspect = function (game, j) {
    const p = game.players[j];
    if (p.won || p.melds.length < 2) return false;
    return p.melds.every((m) => m.type === 'peng' || m.type === 'gang');
  };

  // ======== 确定性精确评估（二阶进张 + 改良度 + 好形率 + 精确多步DP，零随机噪声） ========
  function bestDiscardStats(c, que, melds, unseen, cap, shTarget) {
    const ex = melds.length;
    let bestMetric = -1, bestUke = 0, bestKinds = 0, bestFanVal = 1.5, bestFan = 0, bestTile = -1;
    for (let u = 0; u < 27; u++) {
      if (!c[u]) continue;
      if (que >= 0 && suit(u) === que) continue;
      c[u]--;
      if (shTarget === 0) {
        let wCnt = 0, wKinds = 0, wValSum = 0, wFanSum = 0;
        for (let w = 0; w < 27; w++) {
          if ((que >= 0 && suit(w) === que) || c[w] >= 4 || unseen[w] <= 0) continue;
          c[w]++;
          if (MJ.shanten(c, que, ex) === -1) {
            const f = MJ.calcFan(c, melds, {}, cap);
            wCnt += unseen[w];
            wKinds++;
            wValSum += f.value * unseen[w];
            wFanSum += f.fan * unseen[w];
          }
          c[w]--;
        }
        const metric = wValSum + wCnt * 0.15;
        if (metric > bestMetric) {
          bestMetric = metric; bestUke = wCnt; bestKinds = wKinds;
          bestFanVal = wCnt ? wValSum / wCnt : 1.5;
          bestFan = wCnt ? wFanSum / wCnt : 0;
          bestTile = u;
        }
      } else {
        const uk = MJ.ukeire(c, que, ex, unseen);
        // 形状微加分：优先保留两面/对子/连张（等价于天凤牌理）
        const metric = uk.total * 10 + uk.kinds * 2 - MJ.keepVal(c, u) * 0.05;
        if (uk.sh === shTarget && metric > bestMetric) {
          bestMetric = metric; bestUke = uk.total; bestKinds = uk.kinds; bestTile = u;
        }
      }
      c[u]++;
    }
    return { tile: bestTile, uke: bestUke, kinds: bestKinds, fanVal: bestFanVal, fan: bestFan };
  }

  /**
   * 精确牌效与期望胜率分析（完全替代低次数随机蒙特卡洛）
   * 返回 { sh, uke, kinds, list, win, avgFan, avgValue, goodShapeRate, nextUke, improveTiles, zimoRate }
   */
  MJ.evalExact = function (c0, que, melds, unseen, nDraws, U, A, cap, jiadi) {
    const c = Int8Array.from(c0);
    const ex = melds.length;
    const uk = MJ.ukeire(c, que, ex, unseen);
    const sh = uk.sh;
    const ronMul = Math.max(0, A - 1);

    if (sh < 0) {
      const f = MJ.calcFan(c, melds, { zimo: true }, cap);
      const zv = (f.value + (jiadi ? 1 : 0)) * Math.max(1, ronMul);
      return { sh, uke: 0, kinds: 0, list: [], win: 1, avgFan: f.fan, avgValue: zv, goodShapeRate: 1, nextUke: 0, improveTiles: 0, zimoRate: 1 };
    }

    if (U <= 0 || nDraws <= 0) {
      return { sh, uke: uk.total, kinds: uk.kinds, list: uk.list, win: 0, avgFan: 0, avgValue: 1.5, goodShapeRate: 0, nextUke: 0, improveTiles: 0, zimoRate: 0 };
    }

    // ---- 听牌（0 向听）：精确计算每张待牌的番数与胡率 ----
    if (sh === 0) {
      let wCnt = 0, wValSum = 0, wFanSum = 0;
      for (const x of uk.list) {
        if (x.n <= 0) continue;
        c[x.t]++;
        const f = MJ.calcFan(c, melds, {}, cap);
        c[x.t]--;
        wCnt += x.n;
        wValSum += f.value * x.n;
        wFanSum += f.fan * x.n;
      }
      const pSelf = Math.min(0.95, wCnt / U);
      const pRon = Math.min(0.95, (wCnt / U) * MJ.RON_P);
      const pz = 1 - Math.pow(1 - pSelf, nDraws);
      const pr = 1 - Math.pow(1 - pRon, nDraws * ronMul);
      const win = 1 - (1 - pz) * (1 - pr);
      const zimoRate = (pz + pr) > 0 ? pz / (pz + pr) : 0.4;
      const baseVal = wCnt ? wValSum / wCnt : 1.5;
      const avgFan = wCnt ? wFanSum / wCnt : 0;
      const zimoVal = (baseVal + (jiadi ? 1 : 0)) * Math.max(1, ronMul);
      const avgValue = zimoRate * zimoVal + (1 - zimoRate) * baseVal;
      const good = uk.kinds >= 2 || wCnt >= 5 ? 1 : 0;
      return { sh, uke: wCnt, kinds: uk.kinds, list: uk.list, win, avgFan, avgValue, goodShapeRate: good, nextUke: wCnt, improveTiles: 0, zimoRate };
    }

    // ---- 一向听（1 向听）：精确穷举每一张进张后的最佳听牌（好形率 + 精确番值） ----
    let nextUkeSum = 0, goodSum = 0, fanValSum = 0, fanSum = 0, totalWeight = 0;
    let improveTiles = 0;
    const pot = MJ.AI ? MJ.AI.potential(c, melds, que, cap) : { fp: 0, value: 1.5, notes: [] };

    if (sh === 1) {
      for (const x of uk.list) {
        if (x.n <= 0) continue;
        c[x.t]++;
        const u2 = Math.max(0, unseen[x.t] - 1);
        const origU = unseen[x.t];
        unseen[x.t] = u2;
        const st = bestDiscardStats(c, que, melds, unseen, cap, 0);
        unseen[x.t] = origU;
        c[x.t]--;
        nextUkeSum += st.uke * x.n;
        if (st.kinds >= 2 || st.uke >= 5) goodSum += x.n;
        fanValSum += st.fanVal * x.n;
        fanSum += st.fan * x.n;
        totalWeight += x.n;
      }
      // 顺便统计「改良张」（不减向听但能让当前进张数明显变多的牌）
      for (let t = 0; t < 27; t++) {
        if ((que >= 0 && suit(t) === que) || unseen[t] <= 0 || uk.list.some((x) => x.t === t)) continue;
        c[t]++;
        const origU = unseen[t];
        unseen[t] = origU - 1;
        let bestAfter = uk.total;
        for (let u = 0; u < 27; u++) {
          if (!c[u] || (que >= 0 && suit(u) === que)) continue;
          c[u]--;
          if (MJ.shanten(c, que, ex) === 1) {
            const uu = MJ.ukeire(c, que, ex, unseen).total;
            if (uu > bestAfter) bestAfter = uu;
          }
          c[u]++;
        }
        unseen[t] = origU;
        c[t]--;
        if (bestAfter >= uk.total + 3) improveTiles += unseen[t];
      }
    } else {
      // ---- 2 向听及以上：精确二阶进张（抽一张有效牌后，次一步的平均有效进张） ----
      const ukeMap = new Set(uk.list.map((x) => x.t));
      for (const x of uk.list) {
        if (x.n <= 0) continue;
        c[x.t]++;
        const origU = unseen[x.t];
        unseen[x.t] = Math.max(0, origU - 1);
        const st = bestDiscardStats(c, que, melds, unseen, cap, sh - 1);
        unseen[x.t] = origU;
        c[x.t]--;
        nextUkeSum += st.uke * x.n;
        if (st.kinds >= 4 || st.uke >= 12) goodSum += x.n;
        totalWeight += x.n;
      }
      // 对中后段快速检测关键改良张（抽到后同向听下进张+3以上）
      if (sh === 2) {
        for (let t = 0; t < 27; t++) {
          if ((que >= 0 && suit(t) === que) || unseen[t] <= 0 || ukeMap.has(t)) continue;
          // 快速剪枝：只检查与手牌相邻的牌
          const r = t % 9;
          const near = c[t] > 0 || (r > 0 && c[t - 1] > 0) || (r < 8 && c[t + 1] > 0) || (r > 1 && c[t - 2] > 0) || (r < 7 && c[t + 2] > 0);
          if (!near) continue;
          c[t]++;
          const origU = unseen[t];
          unseen[t] = origU - 1;
          let bestAfter = uk.total;
          for (let u = 0; u < 27; u++) {
            if (!c[u] || (que >= 0 && suit(u) === que)) continue;
            c[u]--;
            if (MJ.shanten(c, que, ex) === 2) {
              const uu = MJ.ukeire(c, que, ex, unseen).total;
              if (uu > bestAfter) bestAfter = uu;
            }
            c[u]++;
          }
          unseen[t] = origU;
          c[t]--;
          if (bestAfter >= uk.total + 4) improveTiles += unseen[t];
        }
      }
    }

    const avgNextUke = totalWeight ? nextUkeSum / totalWeight : Math.max(4, uk.total * 0.55);
    const goodShapeRate = totalWeight ? goodSum / totalWeight : 0;
    const baseFanVal = sh === 1 && totalWeight ? fanValSum / totalWeight : pot.value / 1.5;
    const avgFan = sh === 1 && totalWeight ? fanSum / totalWeight : pot.fp;

    // 精确多步马尔可夫转移 DP（无随机噪声！）
    const p1 = Math.min(0.92, (uk.total + improveTiles * 0.12) / Math.max(1, U));
    const p2 = Math.min(0.92, avgNextUke / Math.max(1, U - 4));
    const pTenpai = sh === 1 ? p2 : Math.min(0.85, Math.max(3, 5 + goodShapeRate * 4) / Math.max(1, U - 8));
    const pFinal = 1 - Math.pow(1 - pTenpai, 1 + MJ.RON_P * ronMul);
    const steps = sh + 1;
    let dist = new Array(steps + 1).fill(0);
    dist[0] = 1;
    for (let d = 0; d < nDraws; d++) {
      const nd = new Array(steps + 1).fill(0);
      nd[steps] = dist[steps];
      for (let k = 0; k < steps; k++) {
        let pk;
        if (k === steps - 1) pk = pFinal;
        else if (k === 0) pk = p1;
        else if (k === 1) pk = p2;
        else pk = Math.max(0.05, p2 * 0.72);
        nd[k] += dist[k] * (1 - pk);
        nd[k + 1] += dist[k] * pk;
      }
      dist = nd;
    }
    const win = dist[steps];
    const zimoRate = 1 / (1 + MJ.RON_P * ronMul);
    const zimoVal = (baseFanVal + (jiadi ? 1 : 0)) * Math.max(1, ronMul);
    const avgValue = zimoRate * zimoVal + (1 - zimoRate) * baseFanVal;

    return {
      sh,
      uke: uk.total,
      kinds: uk.kinds,
      list: uk.list,
      win,
      avgFan,
      avgValue,
      goodShapeRate,
      nextUke: avgNextUke,
      improveTiles,
      zimoRate,
    };
  };

  // 壁牌（No-chance / One-chance）判断：某张牌附近的「隔断壁」是否已绝张
  MJ.wallNote = function (t, unseen, myC) {
    const r = t % 9;
    const base = t - r;
    const left = (idx) => unseen[base + idx] + (myC ? myC[base + idx] : 0);
    // 可见 4 张 = unseen + myC === 0
    if (r === 0 && left(1) === 0) return '壁牌(2见光，1几乎无顺子听)';
    if (r === 1 && left(2) === 0) return '壁牌(3见光，2难以组顺)';
    if (r === 8 && left(7) === 0) return '壁牌(8见光，9几乎无顺子听)';
    if (r === 7 && left(6) === 0) return '壁牌(7见光，8难以组顺)';
    if (r >= 2 && r <= 6 && (left(r - 1) === 0 || left(r + 1) === 0)) return '半壁牌(邻张绝张)';
    return '';
  };

  // 是否疑似清一色：返回花色或 -1
  MJ.qingSuspect = function (game, j) {
    const p = game.players[j];
    if (p.que < 0) return -1;
    const cnt = [0, 0, 0];
    for (const t of p.history) if (suit(t) !== p.que) cnt[suit(t)]++;
    const meldSuits = new Set(p.melds.map((m) => suit(m.tile)));
    const others = [0, 1, 2].filter((s) => s !== p.que);
    for (const s of others) {
      const o = others.find((x) => x !== s);
      if (cnt[o] >= 4 && cnt[s] <= 1 && (meldSuits.size === 0 || (meldSuits.size === 1 && meldSuits.has(s)))) return s;
    }
    return -1;
  };

  const RANKW = [0.6, 0.85, 1, 1.05, 1.05, 1.05, 1, 0.85, 0.6];
  MJ.danger = function (game, seat, t, unseen) {
    const details = [];
    let safe = 1;
    for (let j = 0; j < 4; j++) {
      if (j === seat) continue;
      const q = game.players[j];
      if (q.won) continue;
      if (suit(t) === q.que) { details.push({ seat: j, p: 0, reason: `${q.name}缺${MJ.SUIT[q.que]}` }); continue; }
      const tp = MJ.tenpaiProb(game, j);
      let w = RANKW[t % 9];
      const reasons = [];
      const u = unseen ? unseen[t] : 3;
      if (u === 0) {
        // 已见 4 张（或自己手牌+明牌=4），绝张不可能点炮
        details.push({ seat: j, p: 0, tp, reason: '绝张安全（已全部见光）' });
        continue;
      }
      w *= 0.5 + (0.5 * Math.min(u, 3)) / 3;
      if (u === 1) reasons.push('只剩1张，偏安全');
      if (q.history.includes(t)) { w *= 0.32; reasons.push(`${q.name}打过（现物）`); }
      const r = t % 9;
      if ((r >= 3 && q.history.includes(t - 3)) || (r <= 5 && q.history.includes(t + 3))) { w *= 0.72; reasons.push('筋牌'); }
      const myC = MJ.counts(game.players[seat].hand);
      const wn = MJ.wallNote(t, unseen, myC);
      if (wn) {
        w *= wn.startsWith('壁牌') ? 0.42 : 0.74;
        reasons.push(wn);
      }
      const qs = MJ.qingSuspect(game, j);
      if (qs === suit(t)) { w *= 1.9; reasons.push(`${q.name}疑似做${MJ.SUIT[qs]}清一色`); }
      else if (qs >= 0) w *= 0.35;
      if (MJ.duiduiSuspect(game, j) && u >= 2) { w *= 1.25; reasons.push(`${q.name}疑似对对胡`); }
      const pj = tp * 0.115 * w;
      safe *= 1 - pj;
      details.push({ seat: j, p: pj, tp, reason: reasons.join('，') });
    }
    return { p: 1 - safe, details };
  };

  MJ.dangerLabel = function (p) {
    if (p < 0.01) return ['安全', 'safe'];
    if (p < 0.04) return ['较安全', 'low'];
    if (p < 0.08) return ['一般', 'mid'];
    if (p < 0.14) return ['危险', 'high'];
    return ['高危', 'vhigh'];
  };
})();


// ===== ai.js =====
/* 电脑对手：新手 / 普通 / 高手 / 雀神 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  const AI = (MJ.AI = {});
  AI.LEVELS = ['新手', '普通', '高手', '雀神'];
  AI.LEVEL_DESC = [
    '只看眼前，常打错牌，不会防守',
    '会算向听数和进张，但不懂防守',
    '有效进张 + 精确概率DP + 筋牌/壁牌读牌防守',
    '二阶进张与改良度穷举 + 听牌好形率精算 + 壁牌避炮（零噪声）',
  ];

  // 川味俏皮话库（按事件触发，营造热门茶馆氛围）
  MJ.BANTER = {
    peng: ['碰一个！', '好牌，先碰起！', '稳当，碰起走！', '借过借过~'],
    gang: ['刮风下雨咯！', '巴适得板，杠起！', '承让承让，给钱哟！', '再来一张！'],
    hu: ['安逸，胡咯！', '不好意思，接炮！', '哈哈，运气不错！', '稳稳落袋~'],
    zimo: ['自摸！巴适惨咯！', '手气爆棚！', '没得办法，牌好嘛！', '给钱给钱~'],
    dealIn: ['哎呀，点炮咯！', '莫笑我嘛！', '失算失算…', '下把扳回来！'],
    quick: ['巴适得板！', '安逸！', '搞快点哟~', '莫慌，稳起！', '手气不错！', '哎呀，点炮咯！'],
  };

  function info(game, seat) {
    const p = game.players[seat];
    const c = MJ.counts(p.hand);
    const unseen = MJ.unseenFor(game, seat);
    let U = 0;
    for (let t = 0; t < 27; t++) U += unseen[t];
    const A = game.players.filter((x) => !x.won).length;
    return { p, c, que: p.que, melds: p.melds, exposed: p.melds.length, unseen, U, A, N: MJ.myDraws(game), cap: game.cfg.cap, jiadi: game.cfg.zimoJiaDi };
  }
  AI.info = info;

  // 牌型潜力（胡牌时的期望番值）
  function potential(c, melds, que, cap) {
    const cnt = [0, 0, 0];
    for (let t = 0; t < 27; t++) cnt[suit(t)] += c[t];
    for (const m of melds) cnt[suit(m.tile)] += 3;
    const total = cnt[0] + cnt[1] + cnt[2] - (que >= 0 ? cnt[que] : 0);
    let fp = 0;
    const notes = [];
    const others = [0, 1, 2].filter((s) => s !== que);
    let main = others[0];
    for (const s of others) if (cnt[s] > cnt[main]) main = s;
    const minor = others.find((s) => s !== main);
    const minorCnt = minor === undefined ? 0 : cnt[minor];
    if (que >= 0 && total >= 10) {
      if (minorCnt === 0) { fp += 2; notes.push(`清一色（${MJ.SUIT[main]}）已成形`); }
      else if (minorCnt === 1 && melds.every((m) => suit(m.tile) === main)) { fp += 0.9; notes.push(`距${MJ.SUIT[main]}清一色仅差 1 张杂牌`); }
      else if (minorCnt === 2 && melds.every((m) => suit(m.tile) === main)) { fp += 0.35; notes.push(`可顺势留意${MJ.SUIT[main]}清一色（杂牌剩2张）`); }
    }
    let pairs = 0, trips = 0, gen = 0;
    for (let t = 0; t < 27; t++) {
      if (suit(t) === que) continue;
      if (c[t] >= 2) pairs++;
      if (c[t] >= 3) trips++;
      if (c[t] === 4) gen++;
    }
    for (const m of melds) { if (m.type !== 'peng') gen++; else if (c[m.tile]) gen++; }
    if (melds.length === 0 && pairs >= 5) { fp += 1.5; notes.push(`对子${pairs}个，七对有戏`); }
    else if (pairs + melds.length >= 4 && (pairs >= 3 || melds.length >= 2)) { fp += 0.7; notes.push('对子多，可往对对胡发展'); }
    if (gen > 0) { fp += gen; notes.push(`有${gen}个根(四张)`); }
    fp = Math.min(fp, cap);
    return { fp, value: 1.5 * Math.pow(2, fp), notes };
  }
  AI.potential = potential;

  function lossEst(game, seat) {
    let l = 3;
    for (let j = 0; j < 4; j++) if (j !== seat && !game.players[j].won && MJ.qingSuspect(game, j) >= 0) l = Math.max(l, 8);
    return l;
  }
  AI.lossEst = lossEst;

  AI.threat = function (game, seat) {
    let m = 0;
    for (let j = 0; j < 4; j++) if (j !== seat) m = Math.max(m, MJ.tenpaiProb(game, j));
    return m;
  };

  // 评估所有可打的牌（高手级启发式），雀神在此基础上再做模拟
  AI.evalDiscards = function (game, seat, allowed) {
    const I = info(game, seat);
    const { c, que, exposed, unseen, U, A, N } = I;
    const must = MJ.hasQue(c, que);
    const loss = lossEst(game, seat);
    const res = [];
    for (let t = 0; t < 27; t++) {
      if (!c[t]) continue;
      if (must && suit(t) !== que) continue;
      if (allowed && !allowed.includes(t)) continue;
      c[t]--;
      const uk = MJ.ukeire(c, que, exposed, unseen);
      const pot = potential(c, I.melds, que, I.cap);
      c[t]++;
      const dg = MJ.danger(game, seat, t, unseen);
      const est = MJ.estWin(uk.sh, uk.total, N, U, A);
      const ev = est * pot.value - dg.p * loss;
      res.push({ tile: t, sh: uk.sh, uke: uk.total, kinds: uk.kinds, list: uk.list, danger: dg.p, dangerDetail: dg.details, est, pot, ev, keep: MJ.keepVal(c, t) });
    }
    res.sort((a, b) => b.ev - a.ev || a.sh - b.sh || b.uke - a.uke || a.keep - b.keep);
    return { list: res, info: I, must, loss };
  };

  // 对候选进行蒙特卡洛
  AI.mcCandidate = function (I, tile, trials) {
    const c = I.c;
    c[tile]--;
    const r = MJ.simulate(c, I.que, I.melds, I.unseen, I.N, I.A, trials, I.cap, I.jiadi);
    c[tile]++;
    return r;
  };

  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

  // ===== 换三张 =====
  AI.chooseSwap = function (game, seat, level) {
    const p = game.players[seat];
    const c = MJ.counts(p.hand);
    const cnt = [0, 1, 2].map((s) => { let n = 0; for (let i = 0; i < 9; i++) n += c[s * 9 + i]; return n; });
    const cand = [0, 1, 2].filter((s) => cnt[s] >= 3);
    if (level === 0) {
      const s = pick(cand);
      const ts = p.hand.filter((t) => suit(t) === s);
      ts.sort(() => Math.random() - 0.5);
      return ts.slice(0, 3);
    }
    return AI.swapAnalysis(c)[0].tiles;
  };
  AI.swapAnalysis = function (c0) {
    const c = Int8Array.from(c0);
    const cnt = [0, 1, 2].map((s) => { let n = 0; for (let i = 0; i < 9; i++) n += c[s * 9 + i]; return n; });
    const out = [];
    for (let s = 0; s < 3; s++) {
      if (cnt[s] < 3) continue;
      const cc = Int8Array.from(c);
      const tiles = [];
      for (let k = 0; k < 3; k++) {
        let best = -1, bv = 1e9;
        for (let i = s * 9; i < s * 9 + 9; i++) if (cc[i]) { const v = MJ.keepVal(cc, i); if (v < bv) { bv = v; best = i; } }
        cc[best]--; tiles.push(best);
      }
      let sh = 99;
      for (let q = 0; q < 3; q++) sh = Math.min(sh, MJ.shanten(cc, q, 0) + (q === s ? 0 : 0.01 * cnt[q]));
      out.push({ suit: s, tiles, sh: Math.round(sh), score: sh + cnt[s] * 0.08, cnt: cnt[s] });
    }
    out.sort((a, b) => a.score - b.score);
    return out;
  };

  // ===== 定缺 =====
  AI.queAnalysis = function (c) {
    const out = [];
    for (let s = 0; s < 3; s++) {
      let n = 0, pairs = 0, iso = 0;
      for (let i = 0; i < 9; i++) {
        const t = s * 9 + i;
        n += c[t];
        if (c[t] >= 2) pairs++;
        if (c[t] === 1) {
          const l1 = i > 0 ? c[t - 1] : 0, r1 = i < 8 ? c[t + 1] : 0, l2 = i > 1 ? c[t - 2] : 0, r2 = i < 7 ? c[t + 2] : 0;
          if (!l1 && !r1 && !l2 && !r2) iso++;
        }
      }
      const sh = MJ.shanten(c, s, 0);
      out.push({ suit: s, count: n, pairs, iso, sh, score: sh * 10 + n * 1.2 + pairs * 0.8 - iso * 0.6 });
    }
    return out.slice().sort((a, b) => a.score - b.score);
  };
  AI.chooseQue = function (game, seat, level) {
    const c = MJ.counts(game.players[seat].hand);
    if (level === 0) {
      const cnt = [0, 1, 2].map((s) => { let n = 0; for (let i = 0; i < 9; i++) n += c[s * 9 + i]; return n; });
      const mn = Math.min(...cnt);
      return pick([0, 1, 2].filter((s) => cnt[s] === mn));
    }
    return AI.queAnalysis(c)[0].suit;
  };

  // ===== 自己回合 =====
  function shouldGang(level, c, que, melds, g) {
    if (level === 0) return true;
    const ex = melds.length;
    const sNow = MJ.shanten(c, que, ex);
    const c2 = Int8Array.from(c);
    if (g.type === 'angang') { c2[g.tile] -= 4; return MJ.shanten(c2, que, ex + 1) <= sNow; }
    c2[g.tile] -= 1;
    return MJ.shanten(c2, que, ex) <= sNow;
  }

  AI.decideSelf = function (game, seat, opt, level) {
    const p = game.players[seat];
    if (level === undefined) level = p.level;
    if (opt.canZimo) return { type: 'zimo' };
    const c = MJ.counts(p.hand);
    for (const g of opt.gangs || []) if (shouldGang(level, c, p.que, p.melds, g)) return g;
    return { type: 'discard', tile: AI.chooseDiscard(game, seat, level, opt.discardable) };
  };

  AI.chooseDiscard = function (game, seat, level, allowed) {
    const p = game.players[seat];
    const c = MJ.counts(p.hand);
    const que = p.que, ex = p.melds.length;
    const must = MJ.hasQue(c, que);
    let cands = [];
    for (let t = 0; t < 27; t++) if (c[t] && (!must || suit(t) === que) && (!allowed || allowed.includes(t))) cands.push(t);
    if (cands.length === 1) return cands[0];

    if (level <= 1) {
      if (must) {
        // 缺门牌：孤张优先
        cands.sort((a, b) => MJ.keepVal(c, a) - MJ.keepVal(c, b));
        return level === 0 ? pick(cands) : cands[0];
      }
      const unseen = MJ.unseenFor(game, seat);
      const scored = cands.map((t) => {
        c[t]--;
        const sh = MJ.shanten(c, que, ex);
        let uke = 0;
        if (level === 1) uke = MJ.ukeire(c, que, ex, unseen).total;
        c[t]++;
        return { t, sh, uke, kv: MJ.keepVal(c, t) };
      });
      const minSh = Math.min(...scored.map((x) => x.sh));
      if (level === 0) {
        if (Math.random() < 0.35) return pick(scored.filter((x) => x.sh <= minSh + 1)).t;
        const best = scored.filter((x) => x.sh === minSh);
        best.sort((a, b) => a.kv - b.kv);
        return Math.random() < 0.5 ? best[0].t : pick(best).t;
      }
      scored.sort((a, b) => a.sh - b.sh || b.uke - a.uke || a.kv - b.kv);
      return scored[0].t;
    }

    const E = AI.evalDiscards(game, seat, allowed);
    let list = E.list;
    if (!list.length) return cands[0];
    if (E.must) {
      // 必须打缺门：有威胁打最安全的，否则先打中张（以后会更危险）
      const thr = AI.threat(game, seat);
      if (thr > 0.25) list.sort((a, b) => a.danger - b.danger || a.keep - b.keep);
      else list.sort((a, b) => b.danger - a.danger || a.keep - b.keep);
      return list[0].tile;
    }
    if (level === 2) return list[0].tile;

    // 雀神：确定性二阶进张 + 好形率 + 改良度 + 精确多步 DP（零随机噪声、毫秒级响应）
    const I = E.info;
    const minSh = Math.min(...list.map((x) => x.sh));
    const maxThr = AI.threat(game, seat);
    if (minSh >= 2 && I.N <= 5 && maxThr >= 0.55) {
      list.sort((a, b) => a.danger - b.danger || a.sh - b.sh || b.uke - a.uke);
      return list[0].tile;
    }

    // 只对最接近最佳向听（minSh / minSh+1）+ 最安全牌做精确二阶穷举
    const cands2 = list.filter((x) => x.sh <= minSh + 1).slice(0, 8);
    const safest = list.slice().sort((a, b) => a.danger - b.danger)[0];
    if (safest && !cands2.includes(safest)) cands2.push(safest);
    let best = null;
    for (const cd of cands2) {
      I.c[cd.tile]--;
      const ex = MJ.evalExact(I.c, I.que, I.melds, I.unseen, I.N, I.U, I.A, I.cap, I.jiadi);
      I.c[cd.tile]++;
      cd.exact = ex;
      // 综合得分 = 精确胡率 × 期望赢分（兼顾好形与二阶进张） - 放炮风险 × 预计损失
      const shapeBonus = ex.goodShapeRate * 0.12 + Math.min(0.08, ex.improveTiles * 0.004);
      cd.ev3 = ex.win * ex.avgValue + shapeBonus - cd.danger * E.loss * 1.35 + ex.uke * 0.001;
      if (!best || cd.ev3 > best.ev3) best = cd;
    }
    return best.tile;
  };

  // ===== 响应他人出牌 =====
  // 评估 14 张等效手牌打出最佳一张后的价值（用于碰后比较）
  AI.bestAfter = function (game, seat, c, melds, level, mcTrials) {
    const p = game.players[seat];
    const que = p.que, ex = melds.length;
    const unseen = MJ.unseenFor(game, seat);
    let U = 0;
    for (let t = 0; t < 27; t++) U += unseen[t];
    const A = game.players.filter((x) => !x.won).length;
    const N = MJ.myDraws(game);
    const loss = lossEst(game, seat);
    const must = MJ.hasQue(c, que);
    const res = [];
    for (let t = 0; t < 27; t++) {
      if (!c[t] || (must && suit(t) !== que)) continue;
      c[t]--;
      const uk = MJ.ukeire(c, que, ex, unseen);
      const pot = potential(c, melds, que, game.cfg.cap);
      c[t]++;
      const dg = MJ.danger(game, seat, t, unseen);
      const est = MJ.estWin(uk.sh, uk.total, N, U, A);
      res.push({ tile: t, sh: uk.sh, uke: uk.total, est, pot, danger: dg.p, ev: est * pot.value - dg.p * loss });
    }
    res.sort((a, b) => b.ev - a.ev);
    if (mcTrials && res.length) {
      for (const r of res.slice(0, 4)) {
        c[r.tile]--;
        const m = MJ.evalExact(c, que, melds, unseen, N, U, A, game.cfg.cap, game.cfg.zimoJiaDi);
        c[r.tile]++;
        r.mc = m;
        r.ev = m.win * m.avgValue + m.goodShapeRate * 0.1 - r.danger * loss;
      }
      res.sort((a, b) => b.ev - a.ev);
    }
    return res[0];
  };

  AI.evalHold = function (game, seat, c, melds, mcTrials) {
    const p = game.players[seat];
    const unseen = MJ.unseenFor(game, seat);
    let U = 0;
    for (let t = 0; t < 27; t++) U += unseen[t];
    const A = game.players.filter((x) => !x.won).length;
    const N = MJ.myDraws(game);
    const uk = MJ.ukeire(c, p.que, melds.length, unseen);
    const pot = potential(c, melds, p.que, game.cfg.cap);
    const r = { sh: uk.sh, uke: uk.total, pot, est: MJ.estWin(uk.sh, uk.total, N, U, A) };
    r.ev = r.est * pot.value;
    if (mcTrials) {
      const m = MJ.evalExact(c, p.que, melds, unseen, N, U, A, game.cfg.cap, game.cfg.zimoJiaDi);
      r.mc = m;
      r.ev = m.win * m.avgValue + m.goodShapeRate * 0.1;
    }
    return r;
  };

  AI.pengEval = function (game, seat, tile, mcTrials) {
    const p = game.players[seat];
    const c = MJ.counts(p.hand);
    const hold = AI.evalHold(game, seat, c, p.melds, mcTrials);
    const c2 = Int8Array.from(c);
    c2[tile] -= 2;
    const melds2 = p.melds.concat([{ type: 'peng', tile }]);
    const after = AI.bestAfter(game, seat, c2, melds2, 3, mcTrials);
    return { hold, after };
  };

  AI.decideResponse = function (game, seat, tile, opt, level) {
    const p = game.players[seat];
    if (level === undefined) level = p.level;
    if (opt.hu) return { type: 'hu' };
    const c = MJ.counts(p.hand);
    const que = p.que, ex = p.melds.length;
    if (opt.gang) {
      if (level === 0) return { type: 'gang' };
      const sNow = MJ.shanten(c, que, ex);
      const c2 = Int8Array.from(c);
      c2[tile] -= 3;
      if (MJ.shanten(c2, que, ex + 1) <= sNow) return { type: 'gang' };
    }
    if (opt.peng || opt.gang) {
      if (level === 0) return Math.random() < 0.8 ? { type: 'peng' } : { type: 'pass' };
      const sNow = MJ.shanten(c, que, ex);
      const c2 = Int8Array.from(c);
      c2[tile] -= 2;
      const sP = MJ.shanten(c2, que, ex + 1);
      if (level === 1) {
        let pairs = 0;
        for (let t = 0; t < 27; t++) if (suit(t) !== que && c[t] >= 2) pairs++;
        return sP < sNow || (sP === sNow && pairs >= 3 && ex + pairs >= 3) ? { type: 'peng' } : { type: 'pass' };
      }
      const e = AI.pengEval(game, seat, tile, level >= 3 ? 120 : 0);
      if (!e.after) return { type: 'pass' };
      return e.after.ev > e.hold.ev * 1.03 + 0.005 ? { type: 'peng' } : { type: 'pass' };
    }
    return { type: 'pass' };
  };
})();

export default MJ;
export { MJ };
