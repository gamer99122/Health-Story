// 通用圖表：只吃傳進來的數列，不讀應用程式狀態。回傳 DOM／SVG 元素，文字都走 textContent。
import { h, sv, tint } from './dom.js';
import { md } from './format.js';

// 小圖縱軸留白：至少涵蓋數值 ±5%，避免小變化被放大成大起伏（走勢小圖與點線圖共用）
export const padOf = (lo, hi) => Math.max((hi - lo) * 0.25, Math.abs(hi) * 0.05, 0.1);
// 標籤靠左右邊緣時改為向內對齊，手機上字較大也不會被裁掉
const edgeAnchor = (cx, W, left, right) => (cx < W * 0.25 ? { x: left, 'text-anchor': 'start' } : cx > W * 0.75 ? { x: right, 'text-anchor': 'end' } : { x: cx, 'text-anchor': 'middle' });

// 座標軸上限取「好看的數字」（1、2、2.5、5、10 乘以 10 的次方）；睡眠頁分期堆疊圖使用
export function niceMax(v) {
  if (!(v > 0)) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].find((k) => k * p >= v) * p;
}

// 每張漸層圖的 id 必須唯一（gauge 與 ringsChart 共用計數）
let ringUid = 0;

// 單圈綠→紫漸層儀表（總覽卡片）：圈長＝有資料天數占期間的比例，純描述資料完整度，文字已寫出天數
export function gauge(p) {
  const id = `gg${ringUid++}`;
  const svg = sv('svg', { viewBox: '0 0 72 72', class: 'gauge', 'aria-hidden': 'true', focusable: 'false' });
  const grad = sv('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
  grad.append(sv('stop', { class: 'gg-a', offset: 0 }), sv('stop', { class: 'gg-b', offset: 1 }));
  svg.append(sv('defs'), sv('circle', { class: 'track', cx: 36, cy: 36, r: 30 }));
  svg.firstChild.append(grad);
  if (p > 0) {
    svg.append(sv('circle', { class: 'arc', cx: 36, cy: 36, r: 30, pathLength: 100, stroke: `url(#${id})`, 'stroke-dasharray': `${p.toFixed(1)} 100`, transform: 'rotate(-90 36 36)' }));
  }
  svg.append(sv('text', { class: 'center', x: 36, y: 36, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, `${Math.round(p)}%`));
  return svg;
}

// 達標率長條：文字已寫出比例，長條只輔助
export const meter = (label, [a, b], color) => {
  const ring = tint(sv('svg', { viewBox: '0 0 36 36', class: 'mini', 'aria-hidden': 'true', focusable: 'false' }), color);
  ring.append(sv('circle', { class: 'track', cx: 18, cy: 18, r: 14 }));
  if (b && a > 0) {
    ring.append(sv('circle', { class: 'arc', cx: 18, cy: 18, r: 14, pathLength: 100, 'stroke-dasharray': `${((a / b) * 100).toFixed(1)} 100`, transform: 'rotate(-90 18 18)' }));
  }
  return h('div', { class: 'meter-row' }, ring, h('span', {}, label), h('span', { class: 'num' }, b ? `${Math.round((a / b) * 100)}%` : '—'));
};

// 單一序列長條圖：不需圖例，最高的一根直接標數值
// 類別少、每項都要標數值時用的橫條清單（HTML 排版，手機上數值不會互相重疊）
// from（選填）為長條的起點，用來畫一段接一段的累計
export function hbars(items, aria) {
  const max = Math.max(0, ...items.map((x) => (x.from ?? 0) + (x.v ?? 0))) || 1;
  return h('div', { class: 'diary hb story-chart', role: 'list', 'aria-label': aria }, items.map((x) => {
    const bar = h('i');
    bar.style.left = `${((x.from ?? 0) / max) * 100}%`;
    bar.style.width = `${((x.v ?? 0) / max) * 100}%`;
    if (x.color) {
      bar.style.setProperty('--bar', x.color);
    }
    return h('div', { class: 'drow', role: 'listitem', 'aria-label': `${x.label}：${x.text || '無紀錄'}` },
      h('span', { class: 'dlab', title: x.label }, x.label), h('div', { class: 'dtrack bar', 'aria-hidden': 'true' }, bar), h('span', { class: 'dval' }, x.text));
  }));
}

export function barChart(items, aria) {
  const W = 600, H = 170, T = 24, B = 22, n = items.length;
  const max = Math.max(0, ...items.map((x) => x.v ?? 0)) || 1;
  const bw = W / n, gap = Math.min(10, bw * 0.3);
  const hi = items.reduce((a, x, i) => (x.v != null && (a < 0 || x.v > items[a].v) ? i : a), -1);
  const every = Math.ceil(n / 12);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bars', role: 'img', 'aria-label': aria });
  items.forEach((x, i) => {
    const bx = i * bw + gap / 2, w = bw - gap, cx = bx + w / 2;
    if (x.v != null) {
      const hgt = Math.max(1, ((H - T - B) * x.v) / max);
      const r = sv('rect', { class: i === hi ? 'bar hi' : 'bar', x: bx, y: H - B - hgt, width: w, height: hgt, rx: Math.min(4, w / 2) });
      r.append(sv('title', {}, `${x.label}：${x.text}`));
      svg.append(r);
      if (i === hi) {
        svg.append(sv('text', { class: 'axis val', y: H - B - hgt - 7, ...edgeAnchor(cx, W, bx, bx + w) }, `最高 ${x.text}`));
      }
    }
    if (i % every === 0) {
      svg.append(sv('text', { class: 'axis', x: cx, y: H - 5, 'text-anchor': 'middle' }, x.label));
    }
  });
  return h('div', { class: 'chartbox story-chart' }, svg);
}

// 依日期位置連接各點，不因中間沒資料而斷線；上下留白避免放大小變化；標出第一點與最後一點
// pts：[{ d, v, tip? }]，tip 為滑鼠提示文字（預設為日期）
export function pointLine(pts, s, e, txt, aria, hiName = '最高') {
  const W = 600, H = 150, L = 16, R = 16, T = 26, B = 34;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const pad = padOf(lo, hi);
  const x = (d) => (e === s ? W / 2 : L + ((d - s) / (e - s)) * (W - L - R));
  const y = (v) => T + (H - T - B) * (1 - (v - (lo - pad)) / (hi - lo + 2 * pad));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'points', role: 'img', 'aria-label': aria });
  svg.append(sv('path', { class: 'cur', d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''), pathLength: 1 }));
  pts.forEach((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    const c = sv('circle', { class: end ? 'dot' : 'dot sm', cx: x(p.d), cy: y(p.v), r: end ? 5 : 2.5 });
    c.append(sv('title', {}, `${p.tip ?? md(p.d)}：${txt(p.v)}`));
    svg.append(c);
  });
  // 頭尾的日期與數值放在圖下方那一列，永遠不會被線壓到
  const label = (p, anchor) => {
    const t = sv('text', { class: 'axis', x: x(p.d), y: H - 8, 'text-anchor': anchor });
    t.append(sv('tspan', {}, `${p.tip ?? md(p.d)}　`), sv('tspan', { class: 'val' }, txt(p.v)));
    svg.append(t);
  };
  label(pts[0], 'start');
  if (pts.length > 1) {
    label(pts[pts.length - 1], 'end');
  }
  // 最高點（不是頭尾時）在點的正上方標「最高」：它是最上面的點，標籤不會壓到線
  const top = pts.reduce((a, p) => (p.v > a.v ? p : a), pts[0]);
  if (pts.length > 2 && top !== pts[0] && top !== pts[pts.length - 1] && top.v > Math.max(pts[0].v, pts[pts.length - 1].v)) {
    svg.append(sv('circle', { class: 'dot', cx: x(top.d), cy: y(top.v), r: 5 }));
    svg.append(sv('text', { class: 'axis val', y: y(top.v) - 10, ...edgeAnchor(x(top.d), W, x(top.d) - 6, x(top.d) + 6) }, `${hiName} ${txt(top.v)}`));
  }
  return h('div', { class: 'chartbox story-chart' }, svg);
}

// 同心圓環：每圈長度 = 完成比例；旁邊直接列出名稱與數字，不只靠顏色辨識
export function ringsChart(items, center) {
  const S0 = 200, c = S0 / 2, sw = 16, uid = ringUid++;
  const svg = sv('svg', { viewBox: `0 0 ${S0} ${S0}`, class: 'rings', 'aria-hidden': 'true', focusable: 'false' });
  const defs = sv('defs');
  svg.append(defs);
  items.forEach(([, [a, b], cls], i) => {
    const r = c - sw / 2 - 2 - i * (sw + 4);
    const p = b ? (a / b) * 100 : 0;
    svg.append(sv('circle', { class: 'track', cx: c, cy: c, r }));
    if (p > 0) {
      // 弧線由淡到濃的同色系漸層；圈的身分仍靠顏色與右側清單對應
      const id = `rg${uid}-${i}`;
      const grad = sv('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
      grad.append(sv('stop', { class: `g-a ${cls}`, offset: 0 }), sv('stop', { class: `g-b ${cls}`, offset: 1 }));
      defs.append(grad);
      svg.append(sv('circle', { class: 'arc', cx: c, cy: c, r, pathLength: 100, stroke: `url(#${id})`, 'stroke-dasharray': `${p.toFixed(1)} 100`, transform: `rotate(-90 ${c} ${c})` }));
    }
  });
  if (center) {
    svg.append(sv('text', { class: 'center', x: c, y: c - 2, 'text-anchor': 'middle' }, center[0]), sv('text', { class: 'center-sub', x: c, y: c + 18, 'text-anchor': 'middle' }, center[1]));
  }
  const list = h('ul', { class: 'ring-list' }, items.map(([name, [a, b], cls]) =>
    h('li', {}, h('i', { class: cls }), h('span', {}, `${name}圈`), h('b', {}, b ? `${Math.round((a / b) * 100)}%` : '—'), h('small', {}, b ? `${a}／${b} 天完成` : '無紀錄'))));
  return h('div', { class: 'ring-wrap' }, svg, list);
}
