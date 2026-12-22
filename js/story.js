// 白話故事：把統計結果寫成一般人看得懂的句子。不碰 DOM，可在 Node 測試。
// 規格限制：只描述資料。不做診斷、不判斷好壞、不做因果推論。可列出公開參考範圍並註明出處，但不據此下判定。
const nf0 = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const nfd = (d) => new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
export const SAME_PCT = 3; // 相對變化小於 3% 視為「差不多」，全站一致

export function hm(min) {
  const r = Math.round(min), h = Math.floor(r / 60), m = r % 60;
  return h ? (m ? `${h} 小時 ${m} 分` : `${h} 小時`) : `${m} 分`;
}

// 和比較期相比的白話片語；words 例如 ['多', '少']、['高', '低']
// abs：改用絕對差門檻判斷「差不多」（百分比型指標用百分點、接近 0 的溫度偏差等，相對百分比沒有意義）
export function versus(cur, prev, cmp, fmtAbs, words = ['多', '少'], abs = null) {
  if (!cmp || cur == null) {
    return '';
  }
  if (prev == null) {
    return `${cmp}沒有資料可比較`;
  }
  const rel = prev ? ((cur - prev) / Math.abs(prev)) * 100 : null;
  const same = abs != null ? Math.abs(cur - prev) < abs : rel != null && Math.abs(rel) < SAME_PCT;
  const diff = fmtAbs(Math.abs(cur - prev));
  // 差距四捨五入後是 0 也算差不多，避免寫出「少 0.0 次」
  if (same || diff === fmtAbs(0)) {
    return `和${cmp}差不多`;
  }
  return `比${cmp}${cur > prev ? words[0] : words[1]} ${diff}`;
}

// 「近 90 天和過去一年平均比」的單行句子；vs 為 versus() 的輸出（可能為空）
export const baselineSentence = (name, cur, vs) => `${name} ${cur}${vs ? '，' + vs : ''}。`;

// 專業名稱的白話說法與「這是什麼」：只說明量的是什麼，不說高低好壞
// 鍵為去掉 HKQuantityTypeIdentifier／HKCategoryTypeIdentifier 前綴後的類型名
export const PLAIN = {
  HeartRate: { name: '心跳', about: '手錶在一天中不同時間量到的每分鐘心跳次數。' },
  RestingHeartRate: { name: '安靜時的心跳', about: '坐著或躺著休息一段時間時，每分鐘的心跳次數。' },
  WalkingHeartRateAverage: { name: '走路時的心跳', about: '走路時每分鐘心跳次數的平均。' },
  HeartRateRecoveryOneMinute: { name: '運動後一分鐘心跳回落', about: '運動結束後一分鐘內，心跳下降了幾下。' },
  HeartRateVariabilitySDNN: { name: '心跳間隔變化（HRV）', about: '每一下心跳之間的間隔長短不一，這個數字表示間隔的變化幅度，單位是毫秒。' },
  AtrialFibrillationBurden: { name: '心房顫動時間比例', about: '手錶估計心房顫動狀態佔整段時間的比例。' },
  OxygenSaturation: { name: '血氧', about: '血液中帶氧的比例，以百分比表示。' },
  RespiratoryRate: { name: '呼吸次數', about: '睡覺時每分鐘的呼吸次數。' },
  VO2Max: { name: '心肺耐力（VO₂ max）', about: '手錶依走路、跑步時的心跳與速度，估算身體每分鐘能使用多少氧氣。' },
  AppleSleepingBreathingDisturbances: { name: '睡覺時呼吸中斷次數', about: '睡覺時每小時偵測到的呼吸中斷次數。' },
  AppleSleepingWristTemperature: { name: '睡覺時手腕溫度', about: '睡覺時手腕溫度和你自己平常相比的變化量，不是體溫。' },
  SixMinuteWalkTestDistance: { name: '六分鐘能走多遠', about: '手機估計你六分鐘內可以走的距離。' },
  BodyMassIndex: { name: 'BMI', about: '體重（公斤）除以身高（公尺）的平方。' },
  BodyFatPercentage: { name: '體脂率', about: '體重中脂肪所佔的比例。' },
  LeanBodyMass: { name: '去掉脂肪的體重', about: '體重扣掉脂肪後的重量。' },
  WalkingSpeed: { name: '走路速度', about: '平常走路時每小時能走幾公里。' },
  WalkingStepLength: { name: '步伐長度', about: '走路時每一步跨出的距離。' },
  WalkingDoubleSupportPercentage: { name: '雙腳同時著地的時間', about: '走路時兩隻腳同時踩在地上的時間，佔整段走路時間的比例。' },
  WalkingAsymmetryPercentage: { name: '左右腳步伐不一致', about: '走路時左右腳步伐速度不同的步數所佔的比例。' },
  AppleWalkingSteadiness: { name: '走路穩定度', about: '手機依步伐、平衡估算的走路穩定程度。' },
  StairAscentSpeed: { name: '上樓速度', about: '爬樓梯時每秒上升幾公尺。' },
  StairDescentSpeed: { name: '下樓速度', about: '下樓梯時每秒下降幾公尺。' },
  RunningStrideLength: { name: '跑步步幅', about: '跑步時每一步跨出的距離。' },
  RunningVerticalOscillation: { name: '跑步上下晃動', about: '跑步時身體每一步上下起伏的高度。' },
  RunningGroundContactTime: { name: '跑步腳踩地時間', about: '跑步時每一步腳踩在地上的時間。' },
  RunningPower: { name: '跑步功率', about: '跑步時身體輸出的力量，單位是瓦特。' },
  BasalEnergyBurned: { name: '靜態消耗熱量', about: '身體不活動時維持運作所消耗的熱量。' },
  ActiveEnergyBurned: { name: '活動消耗熱量', about: '走路、運動等活動額外消耗的熱量。' },
  AppleExerciseTime: { name: '運動時間', about: '手錶判定為快走或更激烈活動的分鐘數。' },
  AppleStandTime: { name: '站著的時間', about: '手錶偵測到你站起來活動的分鐘數。' },
  EnvironmentalAudioExposure: { name: '周遭聲音大小', about: '手錶量到周遭環境的聲音大小，取每天最大的一次。' },
  HeadphoneAudioExposure: { name: '耳機音量', about: '戴耳機聽的音量，取每天最大的一次。' },
  TimeInDaylight: { name: '待在戶外日光下的時間', about: '手錶偵測到你在日光下的分鐘數。' },
  MindfulSession: { name: '正念練習時間', about: '用正念或呼吸 App 練習的分鐘數。' },
};

// 「最近的狀態」三格：固定視窗的大數字與句子。各格 n 為有紀錄天數；紀錄太少時只列數字、不寫範圍與比較。
// prev 為 null 代表比較期紀錄太少
export function recentStories({ sleep: sl, activity: ac, heart: hr }) {
  const out = [];
  const against = (cur, prev, cmp, f, words) => (prev == null ? `${cmp}的紀錄太少，暫不比較` : versus(cur, prev, cmp, f, words));
  if (sl) {
    const text = [];
    if (sl.n >= 14) {
      text.push(`一半的晚上睡 ${hm(sl.range[0])}～${hm(sl.range[1])}，一般一晚${against(sl.med, sl.prev, '前 28 晚', hm)}。`);
    }
    if (sl.n) {
      text.push(`通常 ${sl.bed} 左右睡、${sl.wake} 左右起床。`);
    }
    if (sl.n >= 14 && sl.bedSpan) {
      text.push(`一半的晚上在 ${sl.bedSpan.from}～${sl.bedSpan.to} 之間睡著，前後相隔約 ${hm(sl.bedSpan.min)}。`);
    }
    out.push({ key: 'sleep', title: '睡眠（近 28 晚）', big: sl.n ? hm(sl.med) : '沒有紀錄', unit: sl.n ? '一般一晚（中位數）' : '', text, note: `有紀錄 ${sl.n}／28 晚` });
  }
  if (ac) {
    const { exercise: ex, steps } = ac, text = [];
    const min = (v) => `${nf0.format(v)} 分鐘`, step = (v) => `${nf0.format(v)} 步`;
    if (ex?.n >= 4) {
      text.push(`運動平均每天 ${min(ex.mean)}，${against(ex.mean, ex.prev, '之前 90 天平均', min)}。`);
    }
    if (steps?.n) {
      text.push(`平均每天走 ${step(steps.mean)}${steps.n >= 4 ? '，' + against(steps.mean, steps.prev, '之前 90 天平均', step) : ''}。`);
    }
    const note = [ex && `運動有紀錄 ${ex.n}／7 天`, steps && `步數有紀錄 ${steps.n}／7 天`].filter(Boolean).join('｜');
    const main = ex?.n ? [min(ex.total), '運動時間合計'] : steps?.n ? [step(steps.mean), '平均每天步數'] : ['沒有紀錄', ''];
    out.push({ key: 'activity', title: '活動（近 7 天）', big: main[0], unit: main[1], text, note });
  }
  if (hr) {
    const { rhr, hrv } = hr, text = [];
    const beats = (v) => `${nf0.format(v)} 下`, ms = (v) => `${nf0.format(v)} 毫秒`;
    if (rhr?.n >= 4) {
      text.push(`安靜時的心跳${against(rhr.med, rhr.prev, '之前 90 天', beats, ['高', '低'])}。`);
    }
    if (hrv?.n) {
      text.push(`心跳間隔變化（HRV）一般 ${ms(hrv.med)}${hrv.n >= 4 ? '，' + against(hrv.med, hrv.prev, '之前 90 天', ms, ['高', '低']) : ''}。`);
    }
    const note = [rhr && `心跳有紀錄 ${rhr.n}／7 天`, hrv && `HRV 有紀錄 ${hrv.n}／7 天`].filter(Boolean).join('｜');
    const main = rhr?.n ? [beats(rhr.med), '安靜時每分鐘心跳（中位數）'] : hrv?.n ? [ms(hrv.med), 'HRV（中位數）'] : ['沒有紀錄', ''];
    out.push({ key: 'heart', title: '心跳（近 7 天）', big: main[0], unit: main[1], text, note });
  }
  return out;
}

const few = (valid, days) => (valid < days / 2 ? `這段期間只有 ${valid} 天有紀錄。` : '');
const join = (...parts) => parts.filter(Boolean).join('，');
// 週末對平日的一句話；任一邊沒有資料就略過
function weekendLine(cur, prev, fmt, label, same) {
  if (cur == null || prev == null) {
    return '';
  }
  const v = versus(cur, prev, '平日', fmt);
  return v.startsWith('和') ? same : `${label}${v}。`;
}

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
    t += weekendLine(st.weekend, st.weekday, steps, '週末平均每天', '週末和平日走得差不多。');
    out.push({ key: 'steps', title: '走路', text: t + few(st.valid, days) });
  }
  const en = ctx.energy;
  if (en?.valid) {
    const kcal = (v) => `${nf0.format(v)} kcal`;
    const t = join(`${when}你平均每天活動消耗 ${kcal(en.mean)}`, versus(en.mean, en.prev, cmp, kcal)) + '。';
    out.push({ key: 'energy', title: '活動消耗熱量', text: t + weekendLine(en.weekend, en.weekday, kcal, '週末平均每天', '週末和平日活動消耗的熱量差不多。') + few(en.valid, days) });
  }
  const sl = ctx.sleep;
  if (sl?.valid) {
    const t = `你通常在 ${sl.bed} 左右睡、${sl.wake} 左右起床，` + join(`一晚大約睡 ${hm(sl.med)}`, versus(sl.med, sl.prev, cmp, hm)) + '。';
    const wk = weekendLine(sl.weekend, sl.weekday, hm, '週五、週六晚上一晚', '週五、週六晚上和其他晚上睡得差不多。');
    // 時刻差（分鐘，正值＝週末較晚）；相差不到 5 分鐘視為差不多，相對百分比對時刻沒有意義
    const shift = (v) => versus(v, 0, '平日', hm, ['晚', '早'], 5);
    const late = sl.bedShift == null || sl.wakeShift == null ? '' : `週五、週六晚上的入睡時間${shift(sl.bedShift)}，隔天起床時間${shift(sl.wakeShift)}。`;
    out.push({ key: 'sleep', title: '睡眠', text: t + wk + late + few(sl.valid, days) });
  }
  const wo = ctx.workouts;
  if (wo?.count) {
    const times = (v) => `${nf0.format(v)} 次`;
    let t = join(`${when}你記錄了 ${times(wo.count)}運動，加起來大約 ${hm(wo.dur)}`, versus(wo.count, wo.prev, cmp, times)) + '。';
    if (wo.topName) {
      t += `最常做的是${wo.topName}（${times(wo.topCount)}）。`;
    }
    const rate = (v) => `${nfd(1).format(v)} 次`;
    t += weekendLine(wo.weekend, wo.weekday, rate, '週末平均每天', '週末和平日運動的次數差不多。');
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
