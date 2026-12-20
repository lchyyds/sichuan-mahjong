global.window = global;
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
require('../public/js/tiles.js');
require('../public/js/rules.js');
require('../public/js/sim.js');
require('../public/js/ai.js');
require('../public/js/advisor.js');
window.MJ.Audio = {
  init() {}, tile() {}, draw() {}, select() {}, button() {}, tick() {}, whoosh() {},
  peng() {}, gang() {}, gong() {}, hu() {}, coins() {}, jingle() {}, dice() {}, speak() {}, setMusic() {}
};
require('../public/js/game.js');

const MJ = window.MJ;
const assert = require('assert');

function h(str) {
  const arr = []; let buf = [];
  for (const ch of str) {
    if (/\d/.test(ch)) buf.push(+ch);
    else { const s = { m: 0, s: 1, p: 2 }[ch]; buf.forEach(d => arr.push(s * 9 + d - 1)); buf = []; }
  }
  return MJ.counts(arr);
}

// 1. Exact shanten unit tests (including 4-of-a-kind traps!)
const cases = [
  ['123m456m789m11s234s', -1, 2, 0],
  ['123m456m789m11s23s', 0, 2, 0],
  ['11223344556677m', -1, 2, 0],
  ['11112233445566m', -1, 2, 0], // 龙七对
  ['1112233445566m', 0, 2, 0],   // 听 1m 成龙七对
  ['1122334455667m', 0, 2, 0],
  ['123m456m789m1s', 0, 2, 1],   // 10 tiles, 1 exposed meld
  ['123m456m78m11s23s5p', 1, 2, 0], // 13 tiles with 1 que tile
  ['123m456m11s', -1, 2, 2],     // 8 tiles, 2 exposed melds
  ['1m', 0, 2, 4],               // 金钩钓听牌
  ['11m', -1, 2, 4],             // 金钩钓胡牌
  ['1111m234s567s789s', 1, 2, 0], // 4张1m不能单骑第5张1m，也不能拆两对等第5张1m!
  ['1111m9999m11s234s', 1, 2, 0], // 第4张1m可摸2m3m成顺子 -> 1向听
  ['1111m9999m234s56s', 2, 2, 0], // 缺将且两张孤张都是第4张 -> 2向听
  ['1112222333m456s', 0, 2, 0],   // 111m + 222m + 33m(将) + 23m(听1m/4m) + 456s -> 0向听!
  ['1111m', 1, 2, 3],             // 3副露+手里4张1m -> 1向听
];

for (const [s, exp, que, ex] of cases) {
  const c = h(s);
  const got = MJ.shanten(c, que, ex);
  assert.strictEqual(got, exp, `Hand ${s} (ex=${ex}): got sh=${got}, expected ${exp}`);
}
console.log('✅ All 16 tricky shanten unit tests passed!');

// 2. Fuzz 10,000 random hands (with heavy 4-of-a-kind injection): verify sh=0 <=> waits.length>0, sh=1 <=> 1 step from sh=0
let checked0 = 0, checked1 = 0;
for (let it = 0; it < 10000; it++) {
  const ex = it % 5;
  const que = 2; // 缺筒，只发万条
  const need = 3 * (4 - ex) + 1;
  const deck = [];
  for (let t = 0; t < 18; t++) for (let k = 0; k < 4; k++) deck.push(t);
  for (let i = deck.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const hand = [];
  if (it % 3 === 0 && need >= 4) {
    const quad = (Math.random() * 18) | 0;
    hand.push(quad, quad, quad, quad);
    for (const t of deck) { if (hand.length >= need) break; if (t !== quad) hand.push(t); }
  } else {
    for (let k = 0; k < need; k++) hand.push(deck[k]);
  }
  const c = MJ.counts(hand);
  const sh = MJ.shanten(c, que, ex);
  const ws = MJ.waits(c, que, ex);
  if (ws.length > 0) {
    assert.strictEqual(sh, 0, `Hand ${hand} (ex=${ex}) has waits ${ws} but sh=${sh}`);
    checked0++;
  } else {
    assert.notStrictEqual(sh, 0, `Hand ${hand} (ex=${ex}) has sh=0 but NO waits!`);
    // Check if 1 step away from sh=0
    let canReach0 = false;
    for (let draw = 0; draw < 18 && !canReach0; draw++) {
      if (c[draw] >= 4) continue;
      c[draw]++;
      if (MJ.shanten(c, que, ex) === -1) canReach0 = true; // shouldn't happen since ws=[]
      for (let disc = 0; disc < 18; disc++) {
        if (!c[disc]) continue;
        c[disc]--;
        if (MJ.waits(c, que, ex).length > 0) { canReach0 = true; c[disc]++; break; }
        c[disc]++;
      }
      c[draw]--;
    }
    if (canReach0) {
      assert.strictEqual(sh, 1, `Hand ${hand} (ex=${ex}) can reach tenpai in 1 draw, expected sh=1, got ${sh}`);
      checked1++;
    } else {
      assert(sh >= 2, `Hand ${hand} (ex=${ex}) cannot reach tenpai in 1 draw, expected sh>=2, got ${sh}`);
    }
  }
}
console.log(`✅ 10,000 random/4-of-a-kind hands fuzz verified! (tenpai=${checked0}, 1-shanten=${checked1})`);

// 3. Headless 120-round tournament across all 4 AI tiers (Seat0=雀神, Seat1=新手, Seat2=普通, Seat3=高手)
(async () => {
  const dummyUI = {
    render() {}, renderCompass() {}, renderSeats() {}, renderAvatars() {}, renderActions() {},
    onPending() {}, onPendingDone() {}, floatScore() {}, fx() {}, discardPreview() {},
    banner() {}, toast() {}, log() {}
  };
  const cfg = { levels: [0, 1, 2], hint: false, swap3: true, zimoJiaDi: true, cap: 4, timeLimit: 0, speed: 'fast' };
  const game = new MJ.Game(cfg, dummyUI);
  game.players[0].isHuman = false;
  game.players[0].level = 3; // Seat 0 = 雀神
  game.delay = () => Promise.resolve();

  const ROUNDS = 120;
  const t0 = Date.now();
  for (let r = 0; r < ROUNDS; r++) {
    // Rotate levels across seats or keep fixed? Rotatedealer happens naturally, let's check zero-sum every round!
    await game.playRound();
    const sum = game.players.reduce((s, p) => s + p.score, 0);
    assert.strictEqual(sum, 0, `Score not zero-sum after round ${r + 1}: ${sum}`);
  }
  console.log(`✅ ${ROUNDS} full Blood-Battle rounds simulated in ${Date.now() - t0} ms with ZERO errors!`);
  for (const p of game.players) {
    console.log(`  Seat ${p.seat} [${MJ.AI.LEVELS[p.level]}]: total score = ${p.score > 0 ? '+' : ''}${p.score}`);
  }
})();
