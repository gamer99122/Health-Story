// 核心解析：ZIP 目錄、串流解壓、XML 掃描、日彙總。無 DOM，Worker 與 Node 測試共用。
export const LIMITS = { zip: 500 * 2 ** 20, xml: 4 * 2 ** 30, entries: 20000 };
const D = 86400;

export class UserError extends Error {}

// ---------- 指標目錄 ----------
const U = {
  count: { count: 1 },
  km: { km: 1, m: 0.001, cm: 0.00001, mi: 1.609344, ft: 0.0003048, yd: 0.0009144 },
  kcal: { kcal: 1, Cal: 1, kJ: 1 / 4.184, cal: 0.001 },
  min: { min: 1, s: 1 / 60, hr: 60, h: 60 },
  mL: { mL: 1, L: 1000, fl_oz_us: 29.5735295625 },
};
const Q = 'HKQuantityTypeIdentifier', C = 'HKCategoryTypeIdentifier';
// kind: sum=累計（每日擇一來源）, sleep=睡眠；未列 kind 者為已辨識、第二階段支援
export const CATALOG = {
  [Q + 'StepCount']: { name: '步數', kind: 'sum', unit: '步', units: U.count, digits: 0 },
  [Q + 'DistanceWalkingRunning']: { name: '步行跑步距離', kind: 'sum', unit: 'km', units: U.km, digits: 2 },
  [Q + 'DistanceCycling']: { name: '騎車距離', kind: 'sum', unit: 'km', units: U.km, digits: 2 },
  [Q + 'FlightsClimbed']: { name: '爬樓層', kind: 'sum', unit: '層', units: U.count, digits: 0 },
  [Q + 'ActiveEnergyBurned']: { name: '活動熱量', kind: 'sum', unit: 'kcal', units: U.kcal, digits: 0 },
  [Q + 'BasalEnergyBurned']: { name: '基礎熱量', kind: 'sum', unit: 'kcal', units: U.kcal, digits: 0 },
  [Q + 'AppleExerciseTime']: { name: '運動時間', kind: 'sum', unit: '分鐘', units: U.min, digits: 0 },
  [Q + 'AppleStandTime']: { name: '站立分鐘', kind: 'sum', unit: '分鐘', units: U.min, digits: 0 },
  [Q + 'DietaryWater']: { name: '飲水量', kind: 'sum', unit: 'mL', units: U.mL, digits: 0 },
  [Q + 'TimeInDaylight']: { name: '日照分鐘', kind: 'sum', unit: '分鐘', units: U.min, digits: 0 },
  [C + 'SleepAnalysis']: { name: '睡眠', kind: 'sleep' },
  [Q + 'HeartRate']: { name: '心率' },
  [Q + 'RestingHeartRate']: { name: '靜止心率' },
  [Q + 'WalkingHeartRateAverage']: { name: '步行平均心率' },
  [Q + 'HeartRateRecoveryOneMinute']: { name: '一分鐘心率恢復' },
  [Q + 'HeartRateVariabilitySDNN']: { name: 'HRV（SDNN）' },
  [Q + 'AtrialFibrillationBurden']: { name: '心房顫動負荷' },
  [Q + 'OxygenSaturation']: { name: '血氧' },
  [Q + 'RespiratoryRate']: { name: '呼吸頻率' },
  [Q + 'VO2Max']: { name: '有氧適能 VO₂ max' },
  [Q + 'AppleSleepingBreathingDisturbances']: { name: '睡眠呼吸干擾' },
  [Q + 'AppleSleepingWristTemperature']: { name: '睡眠腕溫' },
  [Q + 'SixMinuteWalkTestDistance']: { name: '六分鐘步行距離' },
  [Q + 'Height']: { name: '身高' },
  [Q + 'BodyMass']: { name: '體重' },
  [Q + 'BodyMassIndex']: { name: 'BMI' },
  [Q + 'BodyFatPercentage']: { name: '體脂率' },
  [Q + 'LeanBodyMass']: { name: '除脂體重' },
  [Q + 'WalkingSpeed']: { name: '步速' },
  [Q + 'WalkingStepLength']: { name: '步長' },
  [Q + 'WalkingDoubleSupportPercentage']: { name: '雙腳支撐比例' },
  [Q + 'WalkingAsymmetryPercentage']: { name: '不對稱比例' },
  [Q + 'AppleWalkingSteadiness']: { name: '行走穩定度' },
  [Q + 'StairAscentSpeed']: { name: '上樓速度' },
  [Q + 'StairDescentSpeed']: { name: '下樓速度' },
  [Q + 'RunningSpeed']: { name: '跑速' },
  [Q + 'RunningStrideLength']: { name: '跑步步幅' },
  [Q + 'RunningVerticalOscillation']: { name: '垂直振幅' },
  [Q + 'RunningGroundContactTime']: { name: '觸地時間' },
  [Q + 'RunningPower']: { name: '跑步功率' },
  [Q + 'EnvironmentalAudioExposure']: { name: '環境音量' },
  [Q + 'HeadphoneAudioExposure']: { name: '耳機音量' },
  [C + 'MindfulSession']: { name: '正念' },
  [C + 'HighHeartRateEvent']: { name: '高心率事件' },
  [C + 'LowHeartRateEvent']: { name: '低心率事件' },
  [C + 'IrregularHeartRhythmEvent']: { name: '不規則心律通知' },
  [C + 'AudioExposureEvent']: { name: '環境噪音通知' },
  [C + 'HeadphoneAudioExposureEvent']: { name: '耳機音量通知' },
  [C + 'LowCardioFitnessEvent']: { name: '低心肺適能通知' },
  Workout: { name: '體能訓練（Workout）' },
  ActivitySummary: { name: '活動圓圈（ActivitySummary）' },
};
const SLEEP = {
  HKCategoryValueSleepAnalysisInBed: 'inBed',
  HKCategoryValueSleepAnalysisAsleep: 'unspec',
  HKCategoryValueSleepAnalysisAsleepUnspecified: 'unspec',
  HKCategoryValueSleepAnalysisAsleepCore: 'core',
  HKCategoryValueSleepAnalysisAsleepDeep: 'deep',
  HKCategoryValueSleepAnalysisAsleepREM: 'rem',
  HKCategoryValueSleepAnalysisAwake: 'awake',
};

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c;
  }
  return t;
})();
export function crc32(buf, crc = 0) {
  crc = ~crc;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}

// ---------- ZIP ----------
const CORRUPT = '檔案不是有效的 ZIP，或已損毀。請重新從 iPhone 輸出後再試。';
async function bytes(blob, a, b) {
  return new Uint8Array(await blob.slice(a, b).arrayBuffer());
}

export async function readZipDirectory(blob) {
  if (blob.size > LIMITS.zip) {
    throw new UserError(`ZIP 大小超過 ${LIMITS.zip / 2 ** 20} MiB 上限。`);
  }
  if (blob.size < 22) {
    throw new UserError(CORRUPT);
  }
  const tail = await bytes(blob, Math.max(0, blob.size - 65557), blob.size);
  const dv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new UserError(CORRUPT);
  }
  let count = dv.getUint16(eocd + 10, true);
  let cdSize = dv.getUint32(eocd + 12, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || dv.getUint32(loc, true) !== 0x07064b50) {
      throw new UserError(CORRUPT);
    }
    const off = Number(dv.getBigUint64(loc + 8, true));
    const z = await bytes(blob, off, off + 56);
    const zv = new DataView(z.buffer);
    if (z.length < 56 || zv.getUint32(0, true) !== 0x06064b50) {
      throw new UserError(CORRUPT);
    }
    count = Number(zv.getBigUint64(32, true));
    cdSize = Number(zv.getBigUint64(40, true));
    cdOff = Number(zv.getBigUint64(48, true));
  }
  if (count > LIMITS.entries) {
    throw new UserError(`ZIP 內項目超過 ${LIMITS.entries} 個上限。`);
  }
  if (cdOff + cdSize > blob.size) {
    throw new UserError(CORRUPT);
  }
  const cd = await bytes(blob, cdOff, cdOff + cdSize);
  const cv = new DataView(cd.buffer);
  const dec = new TextDecoder();
  const entries = [];
  let o = 0;
  for (let k = 0; k < count; k++) {
    if (o + 46 > cd.length || cv.getUint32(o, true) !== 0x02014b50) {
      throw new UserError(CORRUPT);
    }
    const nl = cv.getUint16(o + 28, true), el = cv.getUint16(o + 30, true), cl = cv.getUint16(o + 32, true);
    const ent = {
      name: dec.decode(cd.subarray(o + 46, o + 46 + nl)),
      flags: cv.getUint16(o + 8, true),
      method: cv.getUint16(o + 10, true),
      crc: cv.getUint32(o + 16, true),
      cs: cv.getUint32(o + 20, true),
      us: cv.getUint32(o + 24, true),
      lo: cv.getUint32(o + 42, true),
    };
    // ZIP64 擴充欄位：依序只出現值為 0xFFFFFFFF 的欄位
    for (let e = o + 46 + nl, end = e + el; e + 4 <= end; e += 4 + cv.getUint16(e + 2, true)) {
      if (cv.getUint16(e, true) === 1) {
        let p = e + 4;
        for (const f of ['us', 'cs', 'lo']) {
          if (ent[f] === 0xffffffff) {
            ent[f] = Number(cv.getBigUint64(p, true));
            p += 8;
          }
        }
      }
    }
    entries.push(ent);
    o += 46 + nl + el + cl;
  }
  return entries;
}

function isUnsafePath(name) {
  return /^[\\/]/.test(name) || /^[A-Za-z]:/.test(name) || name.split(/[\\/]/).includes('..') || name.includes('\0');
}

export function pickMain(entries) {
  if (entries.some((e) => isUnsafePath(e.name))) {
    throw new UserError('ZIP 內含不安全的路徑（路徑穿越或絕對路徑），已拒絕。');
  }
  const mains = entries.filter((e) => e.name.split(/[\\/]/).pop() === 'export.xml');
  if (mains.length === 0) {
    throw new UserError('ZIP 中找不到 export.xml。請確認是「健康」App 輸出的原始 ZIP。');
  }
  if (mains.length > 1) {
    throw new UserError('ZIP 中有多個 export.xml，無法判斷主檔，已拒絕。');
  }
  const m = mains[0];
  if (m.flags & 1) {
    throw new UserError('主檔已加密，無法讀取。');
  }
  if (m.method !== 0 && m.method !== 8) {
    throw new UserError('主檔使用不支援的壓縮方式。');
  }
  if (m.us > LIMITS.xml) {
    throw new UserError(`主檔解壓後超過 ${LIMITS.xml / 2 ** 30} GiB 上限。`);
  }
  return m;
}

export function countAttachments(entries) {
  return {
    routes: entries.filter((e) => /(^|\/)workout-routes\/[^/]+\.gpx$/i.test(e.name)).length,
    ecg: entries.filter((e) => /(^|\/)electrocardiograms\/[^/]+\.csv$/i.test(e.name)).length,
  };
}

// 逐段產生解壓後文字；結尾核對實際大小與 CRC。
export async function* streamEntryText(blob, ent) {
  const h = await bytes(blob, ent.lo, ent.lo + 30);
  const hv = new DataView(h.buffer);
  if (h.length < 30 || hv.getUint32(0, true) !== 0x04034b50) {
    throw new UserError(CORRUPT);
  }
  const start = ent.lo + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
  if (start + ent.cs > blob.size) {
    throw new UserError(CORRUPT);
  }
  let stream = blob.slice(start, start + ent.cs).stream();
  if (ent.method === 8) {
    stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
  }
  const reader = stream.getReader();
  const td = new TextDecoder('utf-8');
  let crc = 0, n = 0;
  for (;;) {
    let r;
    try {
      r = await reader.read();
    } catch {
      throw new UserError('解壓縮失敗，ZIP 可能已損毀或下載不完整。');
    }
    if (r.done) {
      break;
    }
    n += r.value.length;
    if (n > ent.us || n > LIMITS.xml) {
      throw new UserError('實際解壓量超過宣告大小或上限，已停止。');
    }
    crc = crc32(r.value, crc);
    yield { text: td.decode(r.value, { stream: true }), bytes: n };
  }
  yield { text: td.decode(), bytes: n };
  if (n !== ent.us || crc !== ent.crc) {
    throw new UserError('主檔大小或 CRC 檢查不符，檔案可能已損毀，結果不予顯示。');
  }
}

// ---------- XML 掃描（只辨識標籤；略過 DOCTYPE／註解／CDATA；不展開自訂或外部實體） ----------
function tagEnd(s, i) {
  let q = 0;
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (q) {
      if (c === q) {
        q = 0;
      }
    } else if (c === 34 || c === 39) {
      q = c;
    } else if (c === 62) {
      return i;
    }
  }
  return -1;
}
function declEnd(s, i) {
  let depth = 0, q = 0;
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (q) {
      if (c === q) {
        q = 0;
      }
    } else if (c === 60 && s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      if (e < 0) {
        return -1;
      }
      i = e + 2;
    } else if (c === 34 || c === 39) {
      q = c;
    } else if (c === 91) {
      depth++;
    } else if (c === 93) {
      depth--;
    } else if (c === 62 && depth <= 0) {
      return i + 1;
    }
  }
  return -1;
}

export function createScanner(onOpen, onClose) {
  let buf = '';
  return {
    feed(chunk) {
      buf = buf.length ? buf + chunk : chunk;
      let pos = 0;
      for (;;) {
        const lt = buf.indexOf('<', pos);
        if (lt < 0) {
          pos = buf.length;
          break;
        }
        pos = lt;
        if (lt + 1 >= buf.length) {
          break;
        }
        const c = buf.charCodeAt(lt + 1);
        let end;
        if (c === 63) {
          end = buf.indexOf('?>', lt + 2);
          if (end < 0) {
            break;
          }
          pos = end + 2;
        } else if (c === 33) {
          if (buf.length - lt < 9) {
            break;
          }
          if (buf.startsWith('<!--', lt)) {
            end = buf.indexOf('-->', lt + 4);
            if (end < 0) {
              break;
            }
            pos = end + 3;
          } else if (buf.startsWith('<![CDATA[', lt)) {
            end = buf.indexOf(']]>', lt + 9);
            if (end < 0) {
              break;
            }
            pos = end + 3;
          } else {
            end = declEnd(buf, lt + 2);
            if (end < 0) {
              break;
            }
            pos = end;
          }
        } else {
          end = tagEnd(buf, lt + 1);
          if (end < 0) {
            break;
          }
          if (c === 47) {
            onClose(buf.slice(lt + 2, end).trim());
          } else {
            let body = buf.slice(lt + 1, end);
            const self = body.charCodeAt(body.length - 1) === 47;
            if (self) {
              body = body.slice(0, -1);
            }
            const m = /[\s/]/.exec(body);
            onOpen(m ? body.slice(0, m.index) : body, body, self);
          }
          pos = end + 1;
        }
      }
      buf = buf.slice(pos);
      if (buf.length > 16 * 2 ** 20) {
        throw new UserError('XML 標籤過長或格式錯誤。');
      }
    },
    rest: () => buf,
  };
}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export function decodeXml(v) {
  if (v.indexOf('&') < 0) {
    return v;
  }
  return v.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (m, e) => {
    if (e[0] !== '#') {
      return ENT[e] ?? m; // 自訂實體不展開，保留原文
    }
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
}
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
export function parseAttrs(body) {
  const a = {};
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(body))) {
    a[m[1]] = decodeXml(m[2] ?? m[3]);
  }
  return a;
}

// ---------- 時間 ----------
const TIME = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\s*([+-])(\d\d):?(\d\d)|\s*Z)?$/;
// 回傳 {t: epoch 秒, off: 分鐘, noTz}；缺時區時暫以 +08:00 計並標記
export function parseTime(str) {
  const m = str && TIME.exec(str);
  if (!m) {
    return null;
  }
  const hasZ = !m[7] && /Z$/.test(str);
  const off = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]) : hasZ ? 0 : null;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 - (off ?? 480) * 60;
  return { t, off: off ?? 480, noTz: off === null };
}

// ---------- 區間運算（輸入 [a,b,...] 扁平陣列） ----------
export function union(iv) {
  const p = [];
  for (let i = 0; i < iv.length; i += 2) {
    if (iv[i + 1] > iv[i]) {
      p.push([iv[i], iv[i + 1]]);
    }
  }
  p.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of p) {
    if (out.length && a <= out[out.length - 1]) {
      out[out.length - 1] = Math.max(out[out.length - 1], b);
    } else {
      out.push(a, b);
    }
  }
  return out;
}
export function subtract(A, B) {
  const out = [];
  for (let i = 0; i < A.length; i += 2) {
    let a = A[i];
    const b = A[i + 1];
    for (let j = 0; j < B.length && a < b; j += 2) {
      if (B[j + 1] <= a || B[j] >= b) {
        continue;
      }
      if (B[j] > a) {
        out.push(a, B[j]);
      }
      a = Math.max(a, B[j + 1]);
    }
    if (a < b) {
      out.push(a, b);
    }
  }
  return out;
}
export const len = (u) => {
  let s = 0;
  for (let i = 0; i < u.length; i += 2) {
    s += u[i + 1] - u[i];
  }
  return s;
};

// ---------- 彙總 ----------
export function createAggregator(tz = 'record') {
  const cum = new Map(); // type \1 src \1 day -> [a,b,v,est,...]
  const sleep = new Map(); // src \1 night -> {off, iv:[a,b,stageIdx,...]}
  const types = new Map();
  const q = { records: 0, ok: 0, dup: 0, badTime: 0, badValue: 0, badUnit: 0, missing: 0, unknown: 0, later: 0, noTz: 0, splitDay: 0, splitNight: 0, correlationChild: 0 };
  let exportT = null, inCorr = 0;
  const STAGES = ['inBed', 'unspec', 'core', 'deep', 'rem', 'awake'];

  function stat(type, src, unit, t) {
    let s = types.get(type);
    if (!s) {
      s = { n: 0, first: t, last: t, sources: new Set(), units: new Set() };
      types.set(type, s);
    }
    s.n++;
    s.first = Math.min(s.first, t);
    s.last = Math.max(s.last, t);
    if (src && s.sources.size < 50) {
      s.sources.add(src);
    }
    if (unit && s.units.size < 10) {
      s.units.add(unit);
    }
  }

  function addCum(type, src, s, e, o, v) {
    const push = (d, a, b, val, est) => {
      const k = type + '\u0001' + src + '\u0001' + d;
      let arr = cum.get(k);
      if (!arr) {
        cum.set(k, (arr = []));
      }
      arr.push(a, b, val, est);
    };
    if (e === s) {
      push(Math.floor((s + o) / D), s, e, v, 0);
      return;
    }
    const first = Math.floor((s + o) / D), last = Math.floor((e - 1 + o) / D);
    if (last > first) {
      q.splitDay++;
    }
    for (let d = first; d <= last; d++) {
      const a = Math.max(s, d * D - o), b = Math.min(e, (d + 1) * D - o);
      push(d, a, b, (v * (b - a)) / (e - s), last > first ? 1 : 0);
    }
  }

  // 一晚 = 當地中午至隔日中午，以結束日標示
  function addSleep(src, s, e, o, stage) {
    const nightOf = (t) => Math.floor((t + o - 43200) / D) + 1;
    const first = nightOf(s), last = nightOf(Math.max(s, e - 1));
    if (last > first) {
      q.splitNight++;
    }
    for (let n = first; n <= last; n++) {
      const ns = (n - 1) * D + 43200 - o;
      const a = Math.max(s, ns), b = Math.min(e, ns + D);
      const k = src + '\u0001' + n;
      let x = sleep.get(k);
      if (!x) {
        sleep.set(k, (x = { off: o, iv: [] }));
      }
      x.iv.push(a, b, stage);
    }
  }

  function record(a) {
    q.records++;
    const type = a.type;
    const s = parseTime(a.startDate), e = a.endDate ? parseTime(a.endDate) : s;
    if (!type || !a.startDate) {
      q.missing++;
      return;
    }
    if (!s || !e || e.t < s.t) {
      q.badTime++;
      return;
    }
    stat(type, a.sourceName, a.unit, s.t);
    if (s.noTz) {
      q.noTz++;
    }
    const def = CATALOG[type];
    if (!def) {
      q.unknown++;
      return;
    }
    const src = a.sourceName || '（未標示來源）';
    const o = (tz === 'taipei' ? 480 : s.off) * 60;
    if (def.kind === 'sum') {
      const f = def.units[a.unit];
      if (f === undefined) {
        q.badUnit++;
        return;
      }
      const v = a.value === undefined || a.value === '' ? NaN : Number(a.value) * f;
      if (!Number.isFinite(v)) {
        q.badValue++;
        return;
      }
      addCum(type, src, s.t, e.t, o, v);
    } else if (def.kind === 'sleep') {
      const st = STAGES.indexOf(SLEEP[a.value]);
      if (st < 0) {
        q.badValue++;
        return;
      }
      addSleep(src, s.t, e.t, o, st);
    } else {
      q.later++;
      return;
    }
    q.ok++;
  }

  return {
    open(name, body, self) {
      if (name === 'Record') {
        if (inCorr) {
          q.correlationChild++; // Correlation 子紀錄不重計
        } else {
          record(parseAttrs(body));
        }
      } else if (name === 'Correlation') {
        if (!self) {
          inCorr++;
        }
        const a = parseAttrs(body), s = parseTime(a.startDate);
        if (s && a.type) {
          stat(a.type, a.sourceName, null, s.t);
        }
      } else if (name === 'Workout' || name === 'ActivitySummary') {
        const a = parseAttrs(body);
        const s = parseTime(a.startDate) ?? parseTime(a.dateComponents + ' 12:00:00 +0000');
        if (s) {
          stat(name, a.sourceName, null, s.t);
        }
      } else if (name === 'ExportDate') {
        exportT = parseTime(parseAttrs(body).value);
      }
    },
    close(name) {
      if (name === 'Correlation') {
        inCorr = Math.max(0, inCorr - 1);
      }
    },
    records: () => q.records,
    finish() {
      return { cum: finishCum(cum, q), sleep: finishSleep(sleep), types: finishTypes(types), quality: q, exportT };
    },
  };
}

function finishCum(cum, q) {
  const out = {};
  for (const [k, arr] of cum) {
    const [type, src, d] = k.split('\u0001');
    const rows = [];
    for (let i = 0; i < arr.length; i += 4) {
      rows.push([arr[i], arr[i + 1], arr[i + 2], arr[i + 3]]);
    }
    rows.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
    let sum = 0, n = 0, dup = 0, est = 0;
    const iv = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], p = rows[i - 1];
      if (p && p[0] === r[0] && p[1] === r[1] && p[2] === r[2]) {
        dup++;
        continue;
      }
      sum += r[2];
      n++;
      est |= r[3];
      iv.push(r[0], r[1]);
    }
    q.dup += dup;
    ((out[type] ??= {})[d] ??= {})[src] = { sum, union: len(union(iv)), n, dup, est: !!est };
  }
  return out;
}

export function sleepNight(iv) {
  const by = [[], [], [], [], [], []];
  for (let i = 0; i < iv.length; i += 3) {
    by[iv[i + 2]].push(iv[i], iv[i + 1]);
  }
  const [inBed, unspec, core, deep, rem, awake] = by.map(union);
  const asleep = subtract(union([...by[1], ...by[2], ...by[3], ...by[4]]), awake);
  const staged = [core, deep, rem];
  const excl = staged.map((u, i) => subtract(subtract(u, union(staged.filter((_, j) => j !== i).flat())), awake));
  const exclLen = excl.map(len);
  const stagedLen = len(subtract(union(staged.flat()), awake));
  const m = (x) => x / 60;
  return {
    asleep: m(len(asleep)),
    inBed: m(len(inBed)),
    awake: m(len(awake)),
    core: m(exclLen[0]),
    deep: m(exclLen[1]),
    rem: m(exclLen[2]),
    unspec: m(len(asleep) - exclLen[0] - exclLen[1] - exclLen[2]),
    conflict: stagedLen - exclLen[0] - exclLen[1] - exclLen[2] > 0,
    start: asleep.length ? asleep[0] : null,
    end: asleep.length ? asleep[asleep.length - 1] : null,
  };
}

function finishSleep(sleep) {
  const out = {};
  for (const [k, x] of sleep) {
    const [src, n] = k.split('\u0001');
    (out[n] ??= {})[src] = { ...sleepNight(x.iv), off: x.off };
  }
  return out;
}

function finishTypes(types) {
  return [...types].map(([type, s]) => ({
    type,
    name: CATALOG[type]?.name ?? null,
    status: !CATALOG[type] ? 'unknown' : CATALOG[type].kind ? 'supported' : 'later',
    n: s.n,
    first: s.first,
    last: s.last,
    sources: [...s.sources],
    units: [...s.units],
  }));
}

// ---------- 整體流程 ----------
export async function analyze(blob, { tz = 'record', onProgress = () => {} } = {}) {
  onProgress({ phase: 'zip' });
  const entries = await readZipDirectory(blob);
  const main = pickMain(entries);
  const agg = createAggregator(tz);
  let root = 0; // 0=未見, 1=已開啟, 2=已關閉
  const scanner = createScanner(
    (name, body, self) => {
      if (root === 0) {
        if (name !== 'HealthData') {
          throw new UserError('主檔根節點不是 HealthData，不是 Apple 健康輸出檔。');
        }
        root = self ? 2 : 1;
        return;
      }
      if (root === 1) {
        agg.open(name, body, self);
      }
    },
    (name) => {
      if (name === 'HealthData') {
        root = 2;
      } else if (root === 1) {
        agg.close(name);
      }
    },
  );
  let next = 0;
  onProgress({ phase: 'xml', bytes: 0, total: main.us, records: 0 });
  for await (const c of streamEntryText(blob, main)) {
    scanner.feed(c.text);
    if (c.bytes >= next) {
      next = c.bytes + main.us / 200;
      onProgress({ phase: 'xml', bytes: c.bytes, total: main.us, records: agg.records() });
    }
  }
  if (root !== 2) {
    throw new UserError('XML 內容中斷（缺少結尾 </HealthData>），結果不予顯示。');
  }
  onProgress({ phase: 'agg' });
  const r = agg.finish();
  return { ...r, tz, attachments: countAttachments(entries), mainName: main.name, mainBytes: main.us };
}
