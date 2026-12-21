/* AI 提示器：计算胡率并用中文解释"为什么" */
(function () {
  const MJ = window.MJ;
  const suit = (t) => (t / 9) | 0;
  const pct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
  const T = (t) => `<b class="tn">${MJ.inlineTile(t)}${MJ.name(t)}</b>`;
  const shText = (s) => (s < 0 ? '胡牌' : s === 0 ? '听牌' : `${s}向听`);
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));
  const Adv = (MJ.Advisor = {});

  // ===== 手牌拆解（用于解释） =====
  Adv.decompose = function (c0, que, exposed) {
    const a = Int8Array.from(c0);
    const queTiles = [];
    if (que >= 0) for (let t = que * 9; t < que * 9 + 9; t++) while (a[t] > 0) { queTiles.push(t); a[t]--; }
    const G = 4 - exposed;
    let best = null;
    const gs = [];
    let leaves = 0;
    function score() {
      let m = 0, p = 0, t = 0, iso = 0;
      for (const g of gs) { if (g.k === 'm') m++; else if (g.k === 'p') p++; else if (g.k === 't') t++; else iso++; }
      const up = p > 0 ? 1 : 0;
      const tu = Math.min(t + p - up, G - Math.min(m, G));
      return (2 * Math.min(m, G) + tu + up) * 10 - iso * 0.1 + (t > 0 ? 0.01 : 0);
    }
    function dfs(i) {
      if (leaves > 60000) return;
      while (i < 27 && !a[i]) i++;
      if (i >= 27) { leaves++; const s = score(); if (!best || s > best.s) best = { s, gs: gs.slice() }; return; }
      const r = i % 9;
      const push = (g, tiles) => { tiles.forEach((x) => a[x]--); gs.push(g); dfs(i); gs.pop(); tiles.forEach((x) => a[x]++); };
      if (a[i] >= 3) push({ k: 'm', n: '刻子', ts: [i, i, i] }, [i, i, i]);
      if (r < 7 && a[i + 1] && a[i + 2]) push({ k: 'm', n: '顺子', ts: [i, i + 1, i + 2] }, [i, i + 1, i + 2]);
      if (a[i] >= 2) push({ k: 'p', n: '对子', ts: [i, i] }, [i, i]);
      if (r < 8 && a[i + 1]) push({ k: 't', n: r === 0 || r === 7 ? '边张' : '两面', ts: [i, i + 1] }, [i, i + 1]);
      if (r < 7 && a[i + 2]) push({ k: 't', n: '坎张', ts: [i, i + 2] }, [i, i + 2]);
      push({ k: 'i', n: '孤张', ts: [i] }, [i]);
    }
    dfs(0);
    const groups = best ? best.gs : [];
    for (const t of queTiles) groups.push({ k: 'q', n: '缺门', ts: [t] });
    return groups;
  };

  function groupsHTML(groups) {
    return groups.map((g) => `<span class="grp g-${g.k}">${g.ts.map((t) => MJ.inlineTile(t)).join('')}<em>${g.n}</em></span>`).join('');
  }

  function threatHTML(game, seat) {
    const rows = [];
    for (let j = 0; j < 4; j++) {
      if (j === seat) continue;
      const q = game.players[j];
      if (q.won) { rows.push(`<li><b>${q.name}</b>：已胡牌离场，不会再放炮/点炮</li>`); continue; }
      const tp = MJ.tenpaiProb(game, j);
      const qs = MJ.qingSuspect(game, j);
      let s = `<li><b>${q.name}</b>（缺${q.que >= 0 ? MJ.SUIT[q.que] : '?'}）：听牌可能 <span class="${tp > 0.5 ? 'red' : tp > 0.25 ? 'orange' : 'green'}">${pct(tp)}</span>`;
      const why = [];
      why.push(`已出 ${q.history.length} 张`);
      if (q.melds.length) why.push(`碰杠 ${q.melds.length} 次`);
      if (q.history.slice(-2).some((t) => suit(t) === q.que)) why.push('最近还在打缺门（大概率未听）');
      if (qs >= 0) why.push(`<span class="red">疑似做${MJ.SUIT[qs]}清一色</span>`);
      s += `<small>（${why.join('，')}）</small>；${MJ.SUIT[q.que] || ''}子对他 100% 安全</li>`;
      rows.push(s);
    }
    return `<ul class="threats">${rows.join('')}</ul>`;
  }

  function stageTip(game, best, I, pot) {
    const W = game.wall.length;
    const tips = [];
    if (W > 40) tips.push('前期以<b>牌效率</b>为主：先清缺门，再打孤张幺九（1、9 最难成搭子），保留两面搭子（如 34 等 2/5）。');
    else if (W > 20) tips.push('中期：<b>尽快听牌</b>最重要；同时留意碰过牌、停止打缺门的对手。');
    else tips.push('后期：剩余摸牌很少，<b>听牌率</b>决定一切；如果离听牌还远，应转为防守。');
    if (best && best.sh >= 2 && W < 25) tips.push(`你还是 ${shText(best.sh)}，只剩约 ${I.N} 次摸牌，胡率很低 → <b class="red">建议防守</b>：打对手缺门的牌、已见 3 张的牌、对手刚打过的牌。`);
    if (pot && pot.notes.length) tips.push('牌型价值：' + pot.notes.join('；') + '。番数每 +1，收益翻倍。');
    tips.push('四川麻将没有"吃"，只能碰/杠；没有振听，但有"过手胡"——放弃一次胡牌后，直到你下次摸牌前都不能点炮胡。');
    return `<ul class="tips">${tips.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  }

  function whyWinRate(best, I) {
    const N = I.N, U = I.U, A = I.A;
    const k = best.uke;
    const p = U ? k / U : 0;
    let h = `<div class="why">`;
    h += `<p>胡率由三件事决定：<b>剩余摸牌次数</b>、<b>有效牌数量</b>、<b>离听牌还差几步</b>。</p>`;
    h += `<p>① 牌墙剩 <b>${I.wall}</b> 张，在场 <b>${A}</b> 人轮流摸 → 你大约还能摸 <b>${N}</b> 次。</p>`;
    h += `<p>② 你看不到的牌共 <b>${U}</b> 张（总牌减去你的手牌、所有弃牌和碰杠），其中对你有用的有效牌 <b>${k}</b> 张 → 每摸一张命中概率 p = ${k}/${U} = <b>${pct(p)}</b>。</p>`;
    if (best.sh === 0) {
      const pz = 1 - Math.pow(1 - p, N);
      const pr = 1 - Math.pow(1 - p * MJ.RON_P, N * (A - 1));
      const comb = 1 - (1 - pz) * (1 - pr);
      h += `<p>③ 你已听牌：自摸概率 ≈ 1 − (1 − p)<sup>${N}</sup> = <b>${pct(pz)}</b>；另外其他 ${A - 1} 家共约打出 ${N * (A - 1)} 张牌，可以点炮胡（对手会避炮，按 ${pct(MJ.RON_P)} 折算）≈ <b>${pct(pr)}</b>。合计理论值 ≈ <b>${pct(comb)}</b>。</p>`;
    } else if (best.sh === 1) {
      const wait = p > 0 ? 1 / p : Infinity;
      h += `<p>③ 你是一向听：要先摸到有效牌进入听牌（平均需 ${isFinite(wait) ? wait.toFixed(1) : '∞'} 巡），然后再等胡牌张（听牌后有效牌一般只有 4~8 张）。两步都要在 ${N} 巡内完成，所以胡率明显低于听牌状态。</p>`;
    } else {
      h += `<p>③ 你还差 <b>${best.sh}</b> 步才听牌，每一步都要先摸到对应的牌，概率连乘后下降很快；剩余 ${N} 巡${N < best.sh * 3 ? '几乎不够用' : '还算充裕'}。</p>`;
    }
    if (best.mc) {
      const shapeTxt = best.sh === 1
        ? `听牌好形率（两面/多面）<b>${pct(best.mc.goodShapeRate)}</b>，平均听 <b>${best.mc.nextUke.toFixed(1)}</b> 张`
        : best.sh >= 2
          ? `二阶平均进张 <b>${best.mc.nextUke.toFixed(1)}</b> 张${best.mc.improveTiles ? `，另有改良张 <b>${best.mc.improveTiles}</b> 张` : ''}`
          : (best.mc.goodShapeRate ? '多面/好形听牌' : '单钓/边坎听牌');
      h += `<p>④ 本次由<b>确定性精确牌效引擎</b>（非随机蒙特卡洛！）穷举计算，零抖动：${shapeTxt}；综合胡率 = <b>${pct(best.mc.win)}</b>（自摸理论占比 ${pct(best.mc.zimoRate)}）。</p>`;
    }
    h += `</div>`;
    return h;
  }

  function compareReason(a, b) {
    const r = [];
    if (b.sh > a.sh) r.push(`打${T(b.tile)}会退成 ${shText(b.sh)}，离胡更远`);
    else if (a.uke > b.uke) r.push(`打${T(a.tile)}保留的有效牌多 <b>${a.uke - b.uke}</b> 张（${a.uke} vs ${b.uke}）`);
    else if (a.uke < b.uke && a.mcWin >= b.mcWin) r.push(`${T(b.tile)}进张虽多 ${b.uke - a.uke} 张，但后续形状/价值较差`);
    if (b.danger > a.danger + 0.015) r.push(`${T(b.tile)}放炮率 ${pct(b.danger)}，比 ${pct(a.danger)} 更危险`);
    if (a.mc && b.mc && a.mc.avgValue > b.mc.avgValue * 1.15 && a.mc.win > 0) r.push(`打${T(a.tile)}胡牌时平均得分更高（${a.mc.avgValue.toFixed(1)} vs ${b.mc.avgValue.toFixed(1)}）`);
    if (!r.length) r.push(`两者接近，模拟结果胡率 ${pct(a.mcWin)} vs ${pct(b.mcWin)}`);
    return r.join('；');
  }

  // ====== 出牌分析 ======
  Adv.analyzeDiscard = async function (game, seat, data, isStale, onProgress) {
    const E = MJ.AI.evalDiscards(game, seat, data.discardable);
    const I = E.info;
    I.wall = game.wall.length;
    const list = E.list;
    const handC = MJ.counts(game.players[seat].hand);
    for (let i = 0; i < list.length; i++) {
      if (isStale()) return null;
      const cd = list[i];
      I.c[cd.tile]--;
      cd.mc = MJ.evalExact(I.c, I.que, I.melds, I.unseen, I.N, I.U, I.A, I.cap, I.jiadi);
      I.c[cd.tile]++;
      cd.mcWin = cd.mc.win;
      const shapeBonus = cd.mc.goodShapeRate * 0.12 + Math.min(0.08, (cd.mc.improveTiles || 0) * 0.004);
      cd.score = cd.mc.win * cd.mc.avgValue + shapeBonus - cd.danger * E.loss * 1.35;
      if (cd.sh === 0) {
        const cAfter = Int8Array.from(handC);
        cAfter[cd.tile]--;
        cd.waitsDetail = cd.list.map((x) => {
          cAfter[x.t]++;
          const f = MJ.calcFan(cAfter, I.melds, {}, I.cap);
          cAfter[x.t]--;
          return { t: x.t, n: x.n, fan: f.fan, value: f.value, name: f.name };
        });
      }
      if (onProgress) onProgress(i + 1, list.length);
      await yieldUI();
    }
    list.sort((a, b) => b.score - a.score || a.sh - b.sh || b.uke - a.uke);
    const best = list[0];
    const tileMap = {};
    list.forEach((cd, i) => {
      tileMap[cd.tile] = {
        win: cd.mcWin,
        rank: i,
        danger: cd.danger,
        sh: cd.sh,
        uke: cd.uke,
        score: cd.score,
        waitsDetail: cd.waitsDetail || null,
        bestTile: best.tile,
        bestWin: best.mcWin,
        bestScore: best.score,
      };
    });

    let h = '';
    const curSh = MJ.shanten(handC, I.que, I.exposed);
    h += `<div class="sec"><div class="sec-t">当前局势</div>
      <p>牌墙剩 <b>${I.wall}</b> 张｜你：<b>${shText(curSh)}</b>（打一张后最好 ${shText(best.sh)}）｜预计还能摸 <b>${I.N}</b> 次</p>${threatHTML(game, seat)}</div>`;

    h += `<div class="rec"><div class="rec-l">${MJ.tileHTML(best.tile, 'rec-tile')}</div><div class="rec-r">
      <div class="rec-t">推荐打 <b>${MJ.name(best.tile)}</b></div>
      <div class="rec-m">打后 <b>${shText(best.sh)}</b> · 有效牌 <b>${best.kinds}</b> 种 <b>${best.uke}</b> 张</div>
      <div class="rec-m">胡牌率 <b class="big">${pct(best.mcWin)}</b> · ${best.mc.win ? `胡时均赢 <b>+${best.mc.avgValue.toFixed(1)}分</b>(${best.mc.avgFan < 0.05 ? '平胡为主' : best.mc.avgFan.toFixed(1) + '番'})` : '暂无进胡样本'} · 放炮率 <span class="dg-${MJ.dangerLabel(best.danger)[1]}">${pct(best.danger)}</span></div></div></div>`;

    if (E.must) {
      h += `<div class="sec warn">你手里还有<b>缺门（${MJ.SUIT[I.que]}）</b>的牌，规则要求必须先打完缺门才能打其他牌（不打完不能胡，流局还会被"查花猪"）。缺门牌里优先打：对手正在听牌时打最安全的；否则先打中张（3~7），因为越到后期它们越危险。</div>`;
    }

    // 候选表
    h += `<div class="sec"><div class="sec-t">各打法对比</div><table class="ctab"><tr><th>打</th><th>向听</th><th>进张</th><th>胡率</th><th>期望</th><th>放炮</th></tr>`;
    list.slice(0, 8).forEach((cd, i) => {
      const dl = MJ.dangerLabel(cd.danger);
      h += `<tr class="${i === 0 ? 'best' : ''}" data-tile="${cd.tile}" style="cursor:pointer"><td>${MJ.inlineTile(cd.tile)}${MJ.name(cd.tile)}</td><td>${cd.sh < 0 ? '-' : cd.sh === 0 ? '听' : cd.sh}</td><td>${cd.uke}</td><td>${pct(cd.mcWin)}</td><td>${cd.score.toFixed(2)}</td><td class="dg-${dl[1]}">${dl[0]}</td></tr>`;
    });
    h += `</table><small class="muted">期望 = 胡率 × 胡牌平均收入 − 放炮率 × 预计损失</small></div>`;

    // 为什么
    const after = Int8Array.from(handC);
    after[best.tile]--;
    const groups = Adv.decompose(after, I.que, I.exposed);
    h += `<div class="sec"><div class="sec-t">为什么打 ${MJ.name(best.tile)}？</div>`;
    h += `<p>打后手牌拆解：</p><div class="grps">${groupsHTML(groups)}</div>`;
    const ul = best.list.filter((x) => x.n > 0);
    if (best.sh === 0) h += `<p>你会<b>听牌</b>，听：${ul.map((x) => `${T(x.t)}<small>×${x.n}</small>`).join(' ') || '（已无剩余，建议改听）'}</p>`;
    else h += `<p>能让你进步的有效牌：${ul.map((x) => `${T(x.t)}<small>×${x.n}</small>`).join(' ')}</p>`;
    if (list[1]) h += `<p>与次优 ${T(list[1].tile)} 比较：${compareReason(best, list[1])}。</p>`;
    if (list[2]) h += `<p>与 ${T(list[2].tile)} 比较：${compareReason(best, list[2])}。</p>`;
    const dd = best.dangerDetail.filter((d) => d.reason).map((d) => d.reason);
    h += `<p>安全性：${MJ.name(best.tile)} 放炮率约 ${pct(best.danger)}${dd.length ? '（' + dd.join('；') + '）' : ''}。</p>`;
    h += `</div>`;

    h += `<div class="sec"><div class="sec-t">胡率为什么是 ${pct(best.mcWin)}？</div>${whyWinRate(best, I)}</div>`;
    h += `<div class="sec"><div class="sec-t">怎么打优势更大</div>${stageTip(game, best, I, best.pot)}</div>`;
    return { html: h, tileMap, best: best.tile };
  };

  Adv.analyzeSelf = async function (game, seat, data, isStale, onProgress) {
    const p = game.players[seat];
    let pre = '';
    if (data.canZimo) {
      const f = MJ.calcFan(MJ.counts(p.hand), p.melds, game.selfCtx(p, true), game.cfg.cap);
      return {
        html: `<div class="rec hu"><div class="rec-r"><div class="rec-t">自摸！建议立即 <b>胡</b></div><div class="rec-m">${f.name} · ${f.fan} 番，每家付 ${f.value + (game.cfg.zimoJiaDi ? 1 : 0)} 分</div></div></div>
        <div class="sec"><p>血战到底中先胡的人可以带着分数安全离场，不会再被别人胡、不会被查叫。除非你在追求更大番型且牌墙还很多，否则自摸一定要胡。</p></div>`,
        tileMap: {}, best: null, action: 'zimo',
      };
    }
    if (data.gangs && data.gangs.length) {
      const c = MJ.counts(p.hand);
      const sNow = MJ.shanten(c, p.que, p.melds.length);
      const lines = data.gangs.map((g) => {
        const c2 = Int8Array.from(c);
        let s2;
        if (g.type === 'angang') { c2[g.tile] -= 4; s2 = MJ.shanten(c2, p.que, p.melds.length + 1); }
        else { c2[g.tile] -= 1; s2 = MJ.shanten(c2, p.que, p.melds.length); }
        const good = s2 <= sNow;
        return `<li>${g.type === 'angang' ? '暗杠（下雨，每家付 2 分）' : '巴杠（刮风，每家付 1 分）'} ${T(g.tile)}：杠后 ${shText(s2)}（现在 ${shText(sNow)}） → <b class="${good ? 'green' : 'red'}">${good ? '建议杠：不影响牌效还白拿杠钱，多摸一张牌，并多一个"根"(+1番)' : '不建议杠：会拆掉有用的搭子'}</b>${g.type === 'bagang' ? '<br><small>注意：巴杠时如果别人正好胡这张，会被"抢杠胡"。</small>' : ''}</li>`;
      });
      pre = `<div class="sec"><div class="sec-t">可以杠</div><ul>${lines.join('')}</ul></div>`;
    }
    const r = await Adv.analyzeDiscard(game, seat, data, isStale, onProgress);
    if (!r) return null;
    r.html = pre + r.html;
    return r;
  };

  Adv.analyzeRespond = async function (game, seat, data) {
    const p = game.players[seat];
    const t = data.tile;
    if (data.opts.hu) {
      const c = MJ.counts(p.hand);
      c[t]++;
      const f = MJ.calcFan(c, p.melds, game.ronCtx(data), game.cfg.cap);
      return { html: `<div class="rec hu"><div class="rec-r"><div class="rec-t">可以胡 ${MJ.name(t)}！建议 <b>胡</b></div><div class="rec-m">${f.name} · ${f.fan} 番，点炮者付 ${f.value} 分</div></div></div>
        <div class="sec"><p>如果选择"过"，触发<b>过手胡</b>：直到你下次摸牌前都不能再点炮胡。血战到底中尽早胡牌离场最稳。</p></div>`, action: 'hu' };
    }
    await yieldUI();
    const e = MJ.AI.pengEval(game, seat, t, 300);
    const hold = e.hold, after = e.after;
    let h = '';
    const holdWin = hold.mc ? hold.mc.win : hold.est, aftWin = after && after.mc ? after.mc.win : after ? after.est : 0;
    const doPeng = after && after.ev > hold.ev * 1.03 + 0.005;
    let gangAdv = '';
    if (data.opts.gang) {
      const c = MJ.counts(p.hand);
      const sNow = MJ.shanten(c, p.que, p.melds.length);
      c[t] -= 3;
      const s2 = MJ.shanten(c, p.que, p.melds.length + 1);
      const good = s2 <= sNow;
      gangAdv = `<div class="sec"><div class="sec-t">杠（直杠/刮风）</div><p>杠后 ${shText(s2)}（现在 ${shText(sNow)}）。直杠由打牌者付你 2 分，并且多摸一张牌、多一个根(+1番)。→ <b class="${good ? 'green' : 'red'}">${good ? '建议杠' : '不建议杠（会破坏手牌）'}</b></p></div>`;
      if (good) return { html: gangAdv, action: 'gang' };
    }
    h += `<div class="rec"><div class="rec-l">${MJ.tileHTML(t, 'rec-tile')}</div><div class="rec-r"><div class="rec-t">建议 <b>${doPeng ? '碰' : '不碰（过）'}</b></div>
      <div class="rec-m">不碰：${shText(hold.sh)}，胡率 <b>${pct(holdWin)}</b>，期望 ${hold.ev.toFixed(2)}</div>
      ${after ? `<div class="rec-m">碰后打 ${MJ.name(after.tile)}：${shText(after.sh)}，胡率 <b>${pct(aftWin)}</b>，期望 ${after.ev.toFixed(2)}</div>` : ''}</div></div>`;
    const why = [];
    if (after) {
      if (after.sh < hold.sh) why.push(`碰牌直接让你前进一步（${shText(hold.sh)} → ${shText(after.sh)}），相当于白拿一张有效牌`);
      else if (after.sh > hold.sh) why.push(`碰后反而退步（${shText(hold.sh)} → ${shText(after.sh)}），因为拆掉了对子/搭子`);
      else why.push('碰牌不改变向听数，只是把一个对子变成刻子');
      if (p.melds.length === 0) {
        let pairs = 0;
        const c = MJ.counts(p.hand);
        for (let i = 0; i < 27; i++) if (c[i] >= 2) pairs++;
        if (pairs >= 4) why.push(`你有 ${pairs} 个对子，碰牌会<b>放弃七对</b>（七对 2 番）`);
      }
      if (after.pot.fp > hold.pot.fp) why.push('碰后番型潜力更高（对对胡/清一色方向）');
      why.push('碰牌后手牌变少、更难防守，也更容易暴露牌型');
    }
    h += `<div class="sec"><div class="sec-t">为什么？</div><ul>${why.map((x) => `<li>${x}</li>`).join('')}</ul><small class="muted">基于精确二阶进张与概率 DP 对比“碰”和“不碰”（零随机误差）。</small></div>`;
    return { html: gangAdv + h, action: doPeng ? 'peng' : 'pass' };
  };

  Adv.analyzeDingque = function (game, seat) {
    const c = MJ.counts(game.players[seat].hand);
    const qa = MJ.AI.queAnalysis(c);
    const b = qa[0];
    let h = `<div class="rec"><div class="rec-r"><div class="rec-t">建议定缺 <b style="color:${MJ.suitColor[b.suit]}">${MJ.SUIT[b.suit]}</b></div>
      <div class="rec-m">缺${MJ.SUIT[b.suit]}后手牌 ${shText(b.sh)}</div></div></div>`;
    h += `<div class="sec"><div class="sec-t">三门对比</div><table class="ctab"><tr><th>定缺</th><th>该门张数</th><th>对子</th><th>孤张</th><th>定缺后向听</th></tr>`;
    qa.forEach((x, i) => { h += `<tr class="${i === 0 ? 'best' : ''}"><td>${MJ.SUIT[x.suit]}</td><td>${x.count}</td><td>${x.pairs}</td><td>${x.iso}</td><td>${x.sh}</td></tr>`; });
    h += `</table></div><div class="sec"><div class="sec-t">为什么？</div><ul>
      <li>定缺的那门牌全部要打掉，所以应该选<b>张数最少、最零散</b>的一门，损失最小。</li>
      <li>缺${MJ.SUIT[b.suit]}只需打掉 ${b.count} 张${b.pairs ? `（但要拆 ${b.pairs} 个对子）` : ''}；保留的两门组合后向听数为 ${b.sh}，是三种选择里最好的。</li>
      <li>小技巧：张数接近时，优先保留对子多、连张多的花色；手里某门特别多（≥9张）时，可以考虑冲清一色。</li></ul></div>`;
    return { html: h, action: b.suit };
  };

  // ====== 实时出牌评分与复盘评级 ======
  Adv.gradeMove = function (tileMap, chosenTile) {
    const chosen = tileMap && tileMap[chosenTile];
    if (!chosen) return null;
    const bestWin = chosen.bestWin, bestScore = chosen.bestScore, bestTile = chosen.bestTile;
    const dWin = bestWin - chosen.win; // >0 表示胡率损失
    const dScore = bestScore - chosen.score;
    let label = '良手', cls = 'good', emoji = '👍';
    if (chosenTile === bestTile || chosen.rank === 0 || dScore <= 0.05) {
      label = '妙手'; cls = 'best'; emoji = '✨';
    } else if (dWin <= 0.04 && dScore <= 0.25) {
      label = '良手'; cls = 'good'; emoji = '👍';
    } else if (dWin <= 0.1 && dScore <= 0.65) {
      label = '缓手'; cls = 'meh'; emoji = '⚠️';
    } else {
      label = '恶手'; cls = 'bad'; emoji = '❌';
    }
    return { chosen: chosenTile, best: bestTile, label, cls, emoji, dWin, dScore, win: chosen.win, bestWin };
  };

  Adv.swapSummaryHTML = function (reviews) {
    if (!reviews || !reviews.length) return '';
    const n = reviews.length;
    const cnt = { best: 0, good: 0, meh: 0, bad: 0 };
    let lossSum = 0;
    reviews.forEach((r) => { cnt[r.cls]++; lossSum += Math.max(0, r.dWin); });
    const avgLoss = lossSum / n;
    const acc = Math.round(((cnt.best + cnt.good * 0.85 + cnt.meh * 0.45) / n) * 100);
    let rank = 'S', rcls = 'r-s';
    if (acc < 60 || cnt.bad >= 3) { rank = 'C'; rcls = 'r-c'; }
    else if (acc < 78 || cnt.bad >= 2) { rank = 'B'; rcls = 'r-b'; }
    else if (acc < 90 || cnt.bad >= 1) { rank = 'A'; rcls = 'r-a'; }
    const mistakes = reviews.filter((r) => r.cls === 'bad' || r.cls === 'meh').sort((a, b) => b.dScore - a.dScore).slice(0, 3);
    let h = `<div class="rv-bar">
      <div class="rv-grade ${rcls}">${rank}</div>
      <div class="rv-stats">
        <div><b>AI 复盘评级</b> · 吻合度 <b>${acc}%</b> · 平均胡率损耗 <b>${(avgLoss * 100).toFixed(1)}%</b></div>
        <div class="rv-tags">
          <span class="rt-best">✨妙手 ${cnt.best}</span>
          <span class="rt-good">👍良手 ${cnt.good}</span>
          <span class="rt-meh">⚠️缓手 ${cnt.meh}</span>
          <span class="rt-bad">❌恶手 ${cnt.bad}</span>
        </div>
      </div>
    </div>`;
    if (mistakes.length) {
      h += `<div class="rv-list">${mistakes.map((m) => `<div class="rv-item">
        <span class="rt-${m.cls}">${m.emoji}${m.label}</span>
        打 ${T(m.chosen)}（胡率 ${pct(m.win)}）→ 推荐 ${T(m.best)}（胡率 ${pct(m.bestWin)}${m.dWin > 0.005 ? `，高 +${pct(m.dWin)}` : ''}）
      </div>`).join('')}</div>`;
    }
    return h;
  };

  Adv.analyzeSwap = function (game, seat) {
    const c = MJ.counts(game.players[seat].hand);
    const sa = MJ.AI.swapAnalysis(c);
    const b = sa[0];
    let h = `<div class="rec"><div class="rec-r"><div class="rec-t">建议换出 ${b.tiles.map((t) => T(t)).join(' ')}</div>
      <div class="rec-m">换出${MJ.SUIT[b.suit]}子（你有 ${b.cnt} 张）</div></div></div>`;
    h += `<div class="sec"><div class="sec-t">为什么？</div><ul>
      <li>换三张必须是<b>同一花色</b>的 3 张。最好从准备定缺的那门里挑，等于提前把废牌送走。</li>
      <li>${sa.map((x) => `换${MJ.SUIT[x.suit]}：送走 ${x.tiles.map(MJ.name).join('、')} 后手牌约 ${x.sh} 向听`).join('；')}。</li>
      <li>选 ${MJ.SUIT[b.suit]} 是因为这门张数少、搭子差，换掉后剩下两门更整齐。注意：换回来的 3 张是随机的同一门，换完再决定定缺。</li></ul></div>`;
    return { html: h, action: b.tiles };
  };
})();
