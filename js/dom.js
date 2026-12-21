// DOM 與 SVG 建構工具：不依賴任何應用程式狀態。所有文字一律走 textContent／append，不使用 innerHTML。
export const $ = (id) => document.getElementById(id);
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) {
      continue;
    }
    if (k.startsWith('on')) {
      el.addEventListener(k.slice(2), v);
    } else if (k === 'class') {
      el.className = v;
    } else {
      el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat()) {
    if (c != null && c !== false) {
      el.append(c instanceof Node ? c : String(c));
    }
  }
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
export function sv(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  if (text != null) {
    el.textContent = text;
  }
  return el;
}
export const table = (cols, rows) =>
  h('div', { class: 'scroll' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', typeof c === 'string' && c.length > 14 ? { class: 'text' } : {}, c)))))),
  ));
// 指標顏色：寫入 CSS 變數 --c（CSP 擋內嵌 style 屬性，只能用 style.setProperty）
export const tint = (el, color) => {
  if (color) {
    el.style.setProperty('--c', color);
  } else {
    el.style.removeProperty('--c');
  }
  return el;
};
