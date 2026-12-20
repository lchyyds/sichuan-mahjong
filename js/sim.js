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
