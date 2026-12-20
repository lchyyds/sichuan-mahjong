/* 牌的定义与 SVG 牌面绘制 */
(function () {
  const MJ = (window.MJ = window.MJ || {});
  const SUIT = ['万', '条', '筒'];
  const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  MJ.SUIT = SUIT;
  MJ.CN = CN;
  MJ.suit = (t) => (t / 9) | 0;
  MJ.rank = (t) => (t % 9) + 1;
  MJ.name = (t) => (t === 9 ? '幺鸡' : (t % 9) + 1 + SUIT[(t / 9) | 0]);
  MJ.speakName = (t) => {
    if (t === 9) return '幺鸡';
    const s = (t / 9) | 0, r = t % 9;
    const num = r === 1 ? '二' : CN[r];
    return num + (s === 0 ? '万' : s === 1 ? '条' : '筒');
  };
  MJ.suitColor = ['#c8102e', '#16794a', '#1d4fa8'];

  const BLUE = '#1d4fa8', GREEN = '#16794a', RED = '#c8102e';

  function circle(cx, cy, r, col) {
    return `<g transform="translate(${cx},${cy})">
<circle r="${r}" fill="${col}"/>
<circle r="${(r * 0.78).toFixed(2)}" fill="#fffdf4"/>
<circle r="${(r * 0.6).toFixed(2)}" fill="${col}"/>
<circle r="${(r * 0.36).toFixed(2)}" fill="#fffdf4"/>
<circle r="${(r * 0.18).toFixed(2)}" fill="${col}"/></g>`;
  }
  function bigCircle() {
    let s = `<g transform="translate(30,40)"><circle r="22" fill="${GREEN}"/><circle r="19" fill="#fffdf4"/>`;
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      s += `<circle cx="${(Math.cos(a) * 15.5).toFixed(2)}" cy="${(Math.sin(a) * 15.5).toFixed(2)}" r="2.6" fill="${i % 2 ? BLUE : RED}"/>`;
    }
    s += `<circle r="11" fill="${RED}"/><circle r="8.5" fill="#fffdf4"/><circle r="6" fill="${BLUE}"/><circle r="3" fill="#fffdf4"/><circle r="1.4" fill="${RED}"/></g>`;
    return s;
  }
  function stick(x, y, col, h, rot) {
    h = h || 20;
    const hh = h / 2;
    const dark = col === RED ? '#8a0a1f' : col === BLUE ? '#123576' : '#0d5132';
    return `<g transform="translate(${x},${y}) rotate(${rot || 0})">
<rect x="-3.6" y="${-hh}" width="7.2" height="${h}" rx="3.2" fill="${col}"/>
<rect x="-1.1" y="${-hh + 1.5}" width="2.2" height="${h - 3}" rx="1" fill="#fff" opacity=".35"/>
<rect x="-4.6" y="-1.3" width="9.2" height="2.6" rx="1.2" fill="${dark}"/>
<rect x="-4.6" y="${-hh}" width="9.2" height="2.4" rx="1.2" fill="${dark}"/>
<rect x="-4.6" y="${hh - 2.4}" width="9.2" height="2.4" rx="1.2" fill="${dark}"/></g>`;
  }
  function bird() {
    return `<g>
<path d="M40 40 Q54 30 55 12 Q47 25 41 31Z" fill="${RED}"/>
<path d="M41 45 Q57 42 57 25 Q49 37 41 39Z" fill="${BLUE}"/>
<path d="M40 50 Q54 54 56 40 Q48 47 40 46Z" fill="${GREEN}"/>
<path d="M17 58 Q9 38 22 29 Q33 22 40 34 Q48 50 37 62 Q27 68 17 58Z" fill="${GREEN}"/>
<path d="M22 42 Q31 35 37 46 Q30 54 22 50Z" fill="${BLUE}"/>
<path d="M24 46 Q30 42 34 48" stroke="#fff" stroke-width="1" fill="none" opacity=".6"/>
<circle cx="21" cy="24" r="8" fill="${RED}"/>
<path d="M18 16 Q21 10 25 16" fill="${RED}"/>
<path d="M13.5 23 L6.5 25.5 L13.5 27.5Z" fill="#e8a317"/>
<circle cx="19.5" cy="22.5" r="2" fill="#fff"/><circle cx="19.2" cy="22.6" r="1" fill="#111"/>
<path d="M24 63 L22 73 M33 63 L34 73 M19 73 L25 73 M31 73 L37 73" stroke="${RED}" stroke-width="2" stroke-linecap="round"/>
</g>`;
  }

  function faceSVG(t) {
    const s = MJ.suit(t), r = MJ.rank(t);
    let body = '';
    if (s === 0) {
      body = `<text x="30" y="35" font-size="30" text-anchor="middle" fill="#1b2f78" font-weight="bold" font-family="STKaiti,KaiTi,楷体,serif">${CN[r - 1]}</text>
<text x="30" y="72" font-size="33" text-anchor="middle" fill="${RED}" font-weight="bold" font-family="STKaiti,KaiTi,楷体,serif">萬</text>`;
    } else if (s === 2) {
      const C = circle;
      switch (r) {
        case 1: body = bigCircle(); break;
        case 2: body = C(30, 21, 12.5, GREEN) + C(30, 59, 12.5, BLUE); break;
        case 3: body = C(14, 15, 9.5, BLUE) + C(30, 40, 9.5, RED) + C(46, 65, 9.5, GREEN); break;
        case 4: body = C(17, 21, 11, BLUE) + C(43, 21, 11, GREEN) + C(17, 59, 11, GREEN) + C(43, 59, 11, BLUE); break;
        case 5: body = C(15, 17, 10, BLUE) + C(45, 17, 10, GREEN) + C(30, 40, 10, RED) + C(15, 63, 10, GREEN) + C(45, 63, 10, BLUE); break;
        case 6: body = C(18, 14, 9, GREEN) + C(42, 14, 9, GREEN) + C(18, 43, 9, RED) + C(42, 43, 9, RED) + C(18, 65, 9, RED) + C(42, 65, 9, RED); break;
        case 7: body = C(13, 11, 7.5, GREEN) + C(30, 19, 7.5, GREEN) + C(47, 27, 7.5, GREEN) + C(19, 47, 8, RED) + C(41, 47, 8, RED) + C(19, 67, 8, RED) + C(41, 67, 8, RED); break;
        case 8: [13, 31, 49, 67].forEach((y) => { body += C(19, y, 8.2, BLUE) + C(41, y, 8.2, BLUE); }); break;
        case 9: [[16, BLUE], [40, RED], [64, GREEN]].forEach(([y, col]) => { body += C(13, y, 8, col) + C(30, y, 8, col) + C(47, y, 8, col); }); break;
      }
    } else {
      const S = stick;
      switch (r) {
        case 1: body = bird(); break;
        case 2: body = S(30, 22, BLUE, 26) + S(30, 58, GREEN, 26); break;
        case 3: body = S(30, 22, BLUE, 26) + S(18, 58, GREEN, 26) + S(42, 58, GREEN, 26); break;
        case 4: body = S(19, 22, BLUE, 26) + S(41, 22, GREEN, 26) + S(19, 58, GREEN, 26) + S(41, 58, BLUE, 26); break;
        case 5: body = S(15, 22, GREEN, 26) + S(45, 22, BLUE, 26) + S(30, 40, RED, 26) + S(15, 58, BLUE, 26) + S(45, 58, GREEN, 26); break;
        case 6: [15, 30, 45].forEach((x) => { body += S(x, 22, GREEN, 26) + S(x, 58, BLUE, 26); }); break;
        case 7: body = S(30, 13, RED, 18); [15, 30, 45].forEach((x) => { body += S(x, 40, GREEN, 19) + S(x, 64, GREEN, 19); }); break;
        case 8: body = S(10, 22, GREEN, 25) + S(22, 22, BLUE, 25, 20) + S(38, 22, BLUE, 25, -20) + S(50, 22, GREEN, 25) +
          S(10, 58, GREEN, 25) + S(22, 58, BLUE, 25, -20) + S(38, 58, BLUE, 25, 20) + S(50, 58, GREEN, 25); break;
        case 9: [15, 40, 65].forEach((y) => { body += S(15, y, GREEN, 21) + S(30, y, RED, 21) + S(45, y, BLUE, 21); }); break;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80">${body}</svg>`;
  }
  MJ.faceSVG = faceSVG;
  MJ.faceURL = (t) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(faceSVG(t));

  // 注入 CSS 类 .f0 ~ .f26
  MJ.injectTileCSS = function () {
    let css = '';
    for (let t = 0; t < 27; t++) css += `.f${t}{background-image:url("${MJ.faceURL(t)}")}\n`;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
  };

  // HTML 片段
  MJ.tileHTML = function (t, cls, attrs) {
    return `<div class="tile ${cls || ''}" ${attrs || ''}><i class="face f${t}"></i></div>`;
  };
  MJ.backHTML = function (cls) {
    return `<div class="tile back ${cls || ''}"></div>`;
  };
  MJ.inlineTile = (t) => `<span class="itile"><i class="face f${t}"></i></span>`;
})();
