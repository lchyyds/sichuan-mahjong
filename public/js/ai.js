/* 电脑对手：新手 / 普通 / 高手 / 雀神 */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  const AI = (MJ.AI = {});
  AI.LEVELS = ['新手', '普通', '高手', '雀神'];
  AI.LEVEL_DESC = [
    '只看眼前，常打错牌，不会防守',
    '会算向听数和进张，但不懂防守',
    '计算有效进张+胡牌概率+番型价值，会读牌防守',
    '蒙特卡洛推演+听牌番型精算+残局弃和避炮，不偷看牌',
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
      else if (minorCnt <= 2 && melds.every((m) => suit(m.tile) === main)) { fp += 1; notes.push(`可冲${MJ.SUIT[main]}清一色（杂牌仅剩${minorCnt}张）`); }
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

    // 雀神：残局弃和（离听牌远且剩牌少且对手高概率听牌 -> 优先打绝对安全牌）
    const I = E.info;
    const minSh = Math.min(...list.map((x) => x.sh));
    const maxThr = AI.threat(game, seat);
    if (minSh >= 2 && I.N <= 5 && maxThr >= 0.55) {
      list.sort((a, b) => a.danger - b.danger || a.sh - b.sh || b.uke - a.uke);
      return list[0].tile;
    }

    // 雀神：取前 4 + 进张最多 + 最安全的牌进行精细推演
    const top = list.slice(0, 4);
    const safest = list.slice().sort((a, b) => a.danger - b.danger)[0];
    const maxUke = list.slice().sort((a, b) => b.uke - a.uke || a.sh - b.sh)[0];
    if (!top.includes(safest)) top.push(safest);
    if (maxUke && !top.includes(maxUke)) top.push(maxUke);
    const trials = I.N > 10 ? 150 : 220;
    let best = null;
    for (const cd of top) {
      const r = AI.mcCandidate(I, cd.tile, trials);
      // 听牌时额外用精确胡张数×期望番值平滑
      let val = r.win > 0 ? r.avgValue : cd.pot.value;
      if (cd.sh === 0 && cd.uke > 0) {
        const cAfter = Int8Array.from(I.c);
        cAfter[cd.tile]--;
        let wSum = 0, wCnt = 0;
        for (const x of cd.list) {
          if (x.n <= 0) continue;
          cAfter[x.t]++;
          const f = MJ.calcFan(cAfter, I.melds, {}, I.cap);
          cAfter[x.t]--;
          wSum += f.value * x.n;
          wCnt += x.n;
        }
        if (wCnt > 0) val = Math.max(val, (wSum / wCnt) * 1.15);
      }
      cd.mc = r;
      cd.ev3 = r.win * val - cd.danger * E.loss * 1.35 + cd.uke * 0.001;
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
      for (const r of res.slice(0, 3)) {
        c[r.tile]--;
        const m = MJ.simulate(c, que, melds, unseen, N, A, mcTrials, game.cfg.cap, game.cfg.zimoJiaDi);
        c[r.tile]++;
        r.mc = m;
        r.ev = m.win * (m.win > 0 ? m.avgValue : r.pot.value) - r.danger * loss;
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
      const m = MJ.simulate(c, p.que, melds, unseen, N, A, mcTrials, game.cfg.cap, game.cfg.zimoJiaDi);
      r.mc = m;
      r.ev = m.win * (m.win > 0 ? m.avgValue : pot.value);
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
