// 白話故事：把統計結果寫成一般人看得懂的句子。不碰 DOM，可在 Node 測試。
// 規格限制：只描述資料。不判斷好壞、不做因果推論、不拿醫學標準比較。
const nf0 = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const nfd = (d) => new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
export const SAME_PCT = 3; // 相對變化小於 3% 視為「差不多」，全站一致

export function hm(min) {
  const r = Math.round(min), h = Math.floor(r / 60), m = r % 60;
  return h ? (m ? `${h} 小時 ${m} 分` : `${h} 小時`) : `${m} 分`;
}

// 和比較期相比的白話片語；words 例如 ['多', '少']、['高', '低']
export function versus(cur, prev, cmp, fmtAbs, words = ['多', '少']) {
  if (!cmp || cur == null) {
    return '';
  }
  if (prev == null) {
    return `${cmp}沒有資料可比較`;
  }
  const rel = prev ? ((cur - prev) / Math.abs(prev)) * 100 : null;
  if (cur === prev || (rel != null && Math.abs(rel) < SAME_PCT)) {
    return `和${cmp}差不多`;
  }
  return `比${cmp}${cur > prev ? words[0] : words[1]} ${fmtAbs(Math.abs(cur - prev))}`;
}

const few = (valid, days) => (valid < days / 2 ? `這段期間只有 ${valid} 天有紀錄。` : '');
const join = (...parts) => parts.filter(Boolean).join('，');

// ctx 由畫面層整理好；缺的主題整則略過
export function buildStories(ctx) {
  const { when, cmp, days } = ctx;
  const out = [];
  const st = ctx.steps;
  if (st?.valid) {
    const steps = (v) => `${nf0.format(v)} 步`;
    let t = join(`${when}你平均每天走 ${steps(st.mean)}`, versus(st.mean, st.prev, cmp, steps)) + '。';
    if (st.best) {
      t += `走最多的一天是 ${st.best.date}，共 ${steps(st.best.v)}。`;
    }
    if (st.weekday != null && st.weekend != null) {
      const v = versus(st.weekend, st.weekday, '平日', steps);
      t += v.startsWith('和') ? '週末和平日走得差不多。' : `週末平均每天${v}。`;
    }
    out.push({ key: 'steps', title: '走路', text: t + few(st.valid, days) });
  }
  const sl = ctx.sleep;
  if (sl?.valid) {
    const t = `你通常在 ${sl.bed} 左右睡、${sl.wake} 左右起床，` + join(`一晚大約睡 ${hm(sl.mean)}`, versus(sl.mean, sl.prev, cmp, hm)) + '。';
    out.push({ key: 'sleep', title: '睡眠', text: t + few(sl.valid, days) });
  }
  const wo = ctx.workouts;
  if (wo?.count) {
    const times = (v) => `${nf0.format(v)} 次`;
    let t = join(`${when}你記錄了 ${times(wo.count)}運動，加起來大約 ${hm(wo.dur)}`, versus(wo.count, wo.prev, cmp, times)) + '。';
    if (wo.topName) {
      t += `最常做的是${wo.topName}（${times(wo.topCount)}）。`;
    }
    out.push({ key: 'workouts', title: '運動', text: t });
  }
  const hr = ctx.rhr;
  if (hr?.valid) {
    const beats = (v) => `${nf0.format(v)} 下`;
    const t = join(`安靜時，你的心跳平均每分鐘 ${beats(hr.mean)}`, versus(hr.mean, hr.prev, cmp, beats, ['高', '低'])) + '。';
    out.push({ key: 'rhr', title: '安靜時的心跳', text: t + few(hr.valid, days) });
  }
  const w = ctx.weight;
  if (w?.n) {
    const kg = (v) => `${nfd(1).format(v)} ${w.unit}`;
    let t;
    if (w.n === 1) {
      t = `${when}只量過一次體重：${w.lastDate} 是 ${kg(w.last)}。`;
    } else {
      const diff = w.last - w.first;
      const change = Math.abs(diff) < 0.05 ? '幾乎沒有變化' : `${diff > 0 ? '增加' : '減少'}了 ${kg(Math.abs(diff))}`;
      t = `${when}量了 ${w.n} 次體重，從 ${w.firstDate} 的 ${kg(w.first)} 到 ${w.lastDate} 的 ${kg(w.last)}，${change}。`;
    }
    out.push({ key: 'weight', title: '體重', text: t });
  }
  const r = ctx.rings;
  if (r?.total) {
    let t = `${when}有紀錄的 ${r.total} 天裡，有 ${r.all} 天三個圓圈都完成了。`;
    if (r.rates) {
      t += `各圈完成的比例：活動 ${r.rates.move}%、運動 ${r.rates.exercise}%、站立 ${r.rates.stand}%。`;
    }
    if (r.best?.n) {
      t += `三圈全完成最多的是 ${r.best.label}（${r.best.n} 天）。`;
    }
    out.push({ key: 'rings', title: '活動圓圈', text: t });
  }
  return out;
}
