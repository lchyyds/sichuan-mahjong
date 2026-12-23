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

  // 纯矢量毛笔路径字形（零系统字体依赖，解决 iPhone/安卓/微信 SVG 字体错位、发虚或风格怪异）
  const NUM_PATHS = {
    1: 'M12 52 Q50 47 86 45 L89 51 Q52 54 14 59 Z',
    2: 'M24 31 Q50 28 76 26 L78 32 Q50 35 25 38 Z M13 66 Q50 62 87 60 L89 67 Q50 70 15 74 Z',
    3: 'M22 20 Q50 17 78 16 L80 22 Q50 24 23 27 Z M27 48 Q50 46 73 45 L75 51 Q50 53 28 55 Z M12 76 Q50 72 88 70 L90 77 Q50 80 14 84 Z',
    4: 'M18 22 L25 22 L28 74 L21 75 Z M21 21 Q50 17 82 18 L80 25 Q50 24 22 28 Z M75 20 L83 21 L79 75 L71 74 Z M38 24 L45 24 Q45 45 31 60 L26 55 Q37 43 38 24 Z M55 23 L62 23 L62 45 L72 45 L72 52 L55 52 Z M23 70 Q50 68 77 68 L77 75 Q50 75 23 77 Z',
    5: 'M19 16 Q50 13 81 12 L82 19 Q50 20 20 23 Z M46 18 L54 18 L43 80 L35 79 Z M26 44 Q50 41 72 41 L74 47 L67 79 L59 78 L65 48 Q48 48 27 51 Z M12 79 Q50 75 88 74 L89 82 Q50 83 14 86 Z',
    6: 'M44 8 Q51 14 55 24 L47 28 Q43 18 38 12 Z M13 35 Q50 31 87 30 L88 38 Q50 39 14 43 Z M34 49 L41 53 Q30 72 15 86 L9 80 Q24 67 34 49 Z M59 50 Q73 61 88 77 L81 84 Q68 68 53 56 Z',
    7: 'M13 44 Q49 34 85 28 L87 36 Q50 42 15 52 Z M42 10 L51 11 L49 62 Q49 74 63 74 L77 74 L79 61 L87 64 L84 78 Q82 83 74 83 L60 83 Q40 83 40 62 Z',
    8: 'M37 20 L45 24 Q37 58 14 86 L7 80 Q29 53 37 20 Z M55 21 L63 18 Q73 53 93 79 L85 86 Q65 59 55 21 Z',
    9: 'M39 10 L48 11 Q46 58 15 88 L8 82 Q37 55 39 10 Z M17 36 Q43 32 69 27 L73 32 L68 66 Q67 74 75 74 L81 74 L83 60 L90 63 L88 77 Q86 83 76 83 L71 83 Q58 83 59 66 L63 36 Q41 40 19 44 Z',
  };
  const WAN_PATH = [
    // 草字头 艹
    'M13 18 Q50 14 87 12 L88 19 Q50 21 14 25 Z',
    'M33 6 L41 6 L43 27 L35 28 Z',
    'M62 6 L70 7 L66 28 L58 27 Z',
    // 上方 田
    'M23 30 L30 30 L32 56 L25 56 Z',
    'M25 29 Q50 26 77 27 L75 56 L68 55 L70 33 Q50 33 26 36 Z',
    'M28 42 Q50 40 72 40 L72 46 Q50 46 28 48 Z',
    'M27 52 Q50 50 74 50 L74 56 Q50 56 27 58 Z',
    // 中竖
    'M46 31 L54 31 L53 81 L46 81 Z',
    // 下方框 禸
    'M15 65 L22 65 L23 93 L16 93 Z',
    'M17 64 Q50 61 84 61 L83 90 Q82 96 74 96 L65 95 L63 88 L74 88 Q75 88 76 85 L77 68 Q50 68 18 71 Z',
    // 底横 + 右点
    'M31 79 Q49 77 64 74 L65 81 Q49 84 32 87 Z',
    'M59 69 L65 67 Q71 76 74 84 L67 87 Q64 78 59 69 Z',
  ].join(' ');

  function faceSVG(t) {
    const s = MJ.suit(t), r = MJ.rank(t);
    let body = '';
    if (s === 0) {
      body = `<g transform="translate(11,1) scale(0.38,0.38)"><path d="${NUM_PATHS[r]}" fill="#19337d"/></g>
<g transform="translate(6,35) scale(0.48,0.43)"><path d="${WAN_PATH}" fill="${RED}"/></g>`;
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
