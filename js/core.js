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
U.bpm = { 'count/min': 1 };
U.ms = { ms: 1, s: 1000 };
U.pct = { '%': 'pct' };
U.cm = { cm: 1, m: 100, in: 2.54, ft: 30.48, mm: 0.1 };
U.m = { m: 1, km: 1000, cm: 0.01, ft: 0.3048, yd: 0.9144 };
U.kg = { kg: 1, g: 0.001, lb: 0.45359237 };
U.kmh = { 'km/hr': 1, 'm/s': 3.6, 'mi/hr': 1.609344 };
U.ms2 = { 'm/s': 1, 'ft/s': 0.3048, 'km/hr': 1 / 3.6 };
U.degC = { degC: 1, degF: 'degF' };
U.db = { dBASPL: 1 };
U.W = { W: 1 };
U.vo2 = { 'mL/min·kg': 1, 'mL/kg/min': 1, 'mL/(kg·min)': 1 };
const Q = 'HKQuantityTypeIdentifier', C = 'HKCategoryTypeIdentifier';
const avg = (name, unit, units, digits, extra) => ({ name, kind: 'avg', unit, units, digits, ...extra });
const ev = (name) => ({ name, kind: 'event', unit: '次', digits: 0 });
// kind: sum=累計（每日擇一來源）, dur=以時長累計, sleep=睡眠, avg=量測平均, max=只取最高值, event=事件計數
export const CATALOG = {
  [Q + 'HeartRate']: avg('心率', '次/分', U.bpm, 0),
  [Q + 'RestingHeartRate']: avg('靜止心率', '次/分', U.bpm, 0),
  [Q + 'WalkingHeartRateAverage']: avg('步行平均心率', '次/分', U.bpm, 0),
  [Q + 'HeartRateRecoveryOneMinute']: avg('一分鐘心率恢復', '次/分', U.bpm, 0),
  [Q + 'HeartRateVariabilitySDNN']: avg('HRV（SDNN）', 'ms', U.ms, 0),
  [Q + 'AtrialFibrillationBurden']: avg('心房顫動負荷', '%', U.pct, 1, { percent: true, lowFreq: true }),
  [Q + 'OxygenSaturation']: avg('血氧', '%', U.pct, 1, { percent: true }),
  [Q + 'RespiratoryRate']: avg('呼吸頻率', '次/分', U.bpm, 1),
  [Q + 'VO2Max']: avg('有氧適能 VO₂ max', 'mL/kg/min', U.vo2, 1, { lowFreq: true }),
  [Q + 'AppleSleepingBreathingDisturbances']: avg('睡眠呼吸干擾', '次/小時', { count: 1, 'count/hr': 1 }, 1),
  [Q + 'AppleSleepingWristTemperature']: avg('睡眠腕溫（非核心體溫）', '°C', U.degC, 2),
  [Q + 'SixMinuteWalkTestDistance']: avg('六分鐘步行距離', 'm', U.m, 0, { lowFreq: true }),
  [Q + 'Height']: avg('身高', 'cm', U.cm, 1, { lowFreq: true }),
  [Q + 'BodyMass']: avg('體重', 'kg', U.kg, 1, { lowFreq: true }),
  [Q + 'BodyMassIndex']: avg('BMI', '', { count: 1 }, 1, { lowFreq: true }),
  [Q + 'BodyFatPercentage']: avg('體脂率', '%', U.pct, 1, { percent: true, lowFreq: true }),
  [Q + 'LeanBodyMass']: avg('除脂體重', 'kg', U.kg, 1, { lowFreq: true }),
  [Q + 'WalkingSpeed']: avg('步速', 'km/h', U.kmh, 2),
  [Q + 'WalkingStepLength']: avg('步長', 'cm', U.cm, 1),
  [Q + 'WalkingDoubleSupportPercentage']: avg('雙腳支撐比例', '%', U.pct, 1, { percent: true }),
  [Q + 'WalkingAsymmetryPercentage']: avg('不對稱比例', '%', U.pct, 1, { percent: true }),
  [Q + 'AppleWalkingSteadiness']: avg('行走穩定度', '%', U.pct, 1, { percent: true, lowFreq: true }),
  [Q + 'StairAscentSpeed']: avg('上樓速度', 'm/s', U.ms2, 2),
  [Q + 'StairDescentSpeed']: avg('下樓速度', 'm/s', U.ms2, 2),
  [Q + 'RunningSpeed']: avg('跑速', 'km/h', U.kmh, 2),
  [Q + 'RunningStrideLength']: avg('跑步步幅', 'm', U.m, 2),
  [Q + 'RunningVerticalOscillation']: avg('垂直振幅', 'cm', U.cm, 1),
  [Q + 'RunningGroundContactTime']: avg('觸地時間', 'ms', U.ms, 0),
  [Q + 'RunningPower']: avg('跑步功率', 'W', U.W, 0),
  [Q + 'EnvironmentalAudioExposure']: { name: '環境音量', kind: 'max', unit: 'dB', units: U.db, digits: 0 },
  [Q + 'HeadphoneAudioExposure']: { name: '耳機音量', kind: 'max', unit: 'dB', units: U.db, digits: 0 },
  [C + 'MindfulSession']: { name: '正念分鐘', kind: 'dur', unit: '分鐘', digits: 0 },
  [C + 'HighHeartRateEvent']: ev('高心率事件'),
  [C + 'LowHeartRateEvent']: ev('低心率事件'),
  [C + 'IrregularHeartRhythmEvent']: ev('不規則心律通知'),
  [C + 'AudioExposureEvent']: ev('環境噪音通知'),
  [C + 'EnvironmentalAudioExposureEvent']: ev('環境噪音通知'),
  [C + 'HeadphoneAudioExposureEvent']: ev('耳機音量通知'),
  [C + 'LowCardioFitnessEvent']: ev('低心肺適能通知'),
  Workout: { name: '體能訓練（Workout）', kind: 'workout' },
  ActivitySummary: { name: '活動圓圈（ActivitySummary）', kind: 'rings' },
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
};
export const SLEEP_STAGES = ['inBed', 'unspec', 'core', 'deep', 'rem', 'awake'];

// 依目錄換算單位：回傳數值；undefined=未支援單位；NaN=數值錯誤
export function convert(def, unit, raw) {
  const f = def.units?.[unit];
  if (f === undefined) {
    return undefined;
  }
  const v = raw === undefined || raw === '' ? NaN : Number(raw);
  if (f === 'pct') {
    // shortcut: Apple 以 0–1 小數輸出百分比；>1 視為已是百分數，避免重複乘 100。遇到 0–1 之間的真百分數時需改為依 type 判斷
    return v <= 1 ? v * 100 : v;
  }
  if (f === 'degF') {
    return ((v - 32) * 5) / 9;
  }
  return v * f;
}

export const PACE_TYPES = ['Running', 'Walking', 'Hiking']; // 會顯示配速的運動類型
const WORKOUT_ZH = {
  Running: '跑步', Walking: '步行', Cycling: '騎車', Swimming: '游泳', Hiking: '健行', Yoga: '瑜伽',
  TraditionalStrengthTraining: '傳統肌力訓練', FunctionalStrengthTraining: '功能性肌力訓練', HighIntensityIntervalTraining: '高強度間歇訓練',
  Elliptical: '橢圓機', Rowing: '划船', Other: '其他', MindAndBody: '身心', Dance: '舞蹈', CoreTraining: '核心訓練', Pilates: '皮拉提斯',
  Badminton: '羽球', Tennis: '網球', Basketball: '籃球', Soccer: '足球', TableTennis: '桌球', StairClimbing: '爬樓梯', Cooldown: '緩和運動',
  Stairs: '樓梯', MixedCardio: '混合有氧', Boxing: '拳擊', Golf: '高爾夫', Baseball: '棒球', Volleyball: '排球', Climbing: '攀岩',
};
export const workoutName = (t) => WORKOUT_ZH[t] ?? t;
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
    if (o + 46 + nl + el + cl > cd.length) {
      throw new UserError(CORRUPT); // 長度超出目錄：不檢查的話 DataView 會丟 RangeError，被誤報成「記憶體不足」
    }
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
            if (p + 8 > end) {
              throw new UserError(CORRUPT);
            }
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
    const text = td.decode(r.value, { stream: true });
    // 立即釋放解壓緩衝；否則 1 GB 級輸出的 ArrayBuffer 要等 GC 才回收，分頁記憶體會暴增
    if (r.value.byteOffset === 0 && r.value.byteLength === r.value.buffer.byteLength && r.value.buffer.transfer) {
      r.value.buffer.transfer(0);
    }
    yield { text, bytes: n };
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
  const meas = new Map(); // type \1 day -> [n, sum, min, max, firstT, firstV, lastT, lastV]
  const events = new Map(); // type \1 day -> count
  const seen = new Set();
  const workouts = [], rings = {};
  const q = { records: 0, ok: 0, dup: 0, badTime: 0, badValue: 0, badUnit: 0, missing: 0, unknown: 0, noTz: 0, splitDay: 0, correlationChild: 0 };
  let exportT = null, inCorr = 0, curWorkout = null, birth = null;
  // 心率逐筆樣本：打包成單一數字（秒 × 65536 + 來源編號 × 256 + bpm）放進可成長的 Float64Array，
  // 運動的時間窗在 finish() 時才配對（紀錄與運動在檔案中的先後不固定）
  let hrBuf = new Float64Array(1 << 16), hrN = 0;
  const hrSrc = new Map();
  // 長期保存的字串先複製成獨立字串：V8 子字串會保留整塊解壓緩衝，否則記憶體會隨鍵數暴增
  const interned = new Map();
  const intern = (s) => {
    if (s == null) {
      return s;
    }
    let v = interned.get(s);
    if (v === undefined) {
      v = JSON.parse(JSON.stringify(s));
      interned.set(v, v);
    }
    return v;
  };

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
        arr.off = o; // shortcut: 每小時步數以當天第一筆的時區為準，當天跨時區時會偏幾小時；需要更準再逐筆存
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

  // 一晚 = 當地中午至隔日中午，以結束日標示；睡過中午的部分由 finishSleep() 併回前一晚
  function addSleep(src, s, e, o, stage) {
    const nightOf = (t) => Math.floor((t + o - 43200) / D) + 1;
    const first = nightOf(s), last = nightOf(Math.max(s, e - 1));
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
    const type = intern(a.type);
    a.sourceName = intern(a.sourceName);
    a.unit = intern(a.unit);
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
    const k = def.kind;
    if (k === 'sum' || k === 'avg' || k === 'max') {
      const v = convert(def, a.unit, a.value);
      if (v === undefined) {
        q.badUnit++;
        return;
      }
      if (!Number.isFinite(v)) {
        q.badValue++;
        return;
      }
      if (k === 'sum') {
        addCum(type, src, s.t, e.t, o, v);
      } else {
        if (isDup(type, src, a.device, s.t, e.t, v)) {
          return;
        }
        if (type === Q + 'HeartRate' && v >= 1 && v <= 255) {
          if (hrN === hrBuf.length) {
            const bigger = new Float64Array(hrN * 2);
            bigger.set(hrBuf);
            hrBuf = bigger;
          }
          let sid = hrSrc.get(src);
          if (sid === undefined) {
            hrSrc.set(src, (sid = Math.min(255, hrSrc.size)));
          }
          hrBuf[hrN++] = s.t * 65536 + sid * 256 + Math.round(v);
        }
        // 瞬時量測歸開始日
        const key = type + '\u0001' + Math.floor((s.t + o) / D);
        const m = meas.get(key);
        if (!m) {
          meas.set(key, [1, v, v, v, s.t, v, s.t, v]);
        } else {
          m[0]++;
          m[1] += v;
          m[2] = Math.min(m[2], v);
          m[3] = Math.max(m[3], v);
          if (s.t < m[4]) {
            m[4] = s.t;
            m[5] = v;
          }
          if (s.t >= m[6]) {
            m[6] = s.t;
            m[7] = v;
          }
        }
      }
    } else if (k === 'dur') {
      addCum(type, src, s.t, e.t, o, (e.t - s.t) / 60);
    } else if (k === 'event') {
      if (isDup(type, src, a.device, s.t, e.t, a.value)) {
        return;
      }
      const key = type + '\u0001' + Math.floor((s.t + o) / D);
      events.set(key, (events.get(key) ?? 0) + 1);
    } else if (k === 'sleep') {
      const st = SLEEP_STAGES.indexOf(SLEEP[a.value]);
      if (st < 0) {
        q.badValue++;
        return;
      }
      addSleep(src, s.t, e.t, o, st);
    } else {
      q.unknown++;
      return;
    }
    q.ok++;
  }

  // 雜湊去重（量測、事件、運動）；累計型與睡眠另以區間排序／聯集處理
  function isDup(...parts) {
    const str = parts.join('\u0001');
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    const h = (h1 >>> 0) * 2097152 + (h2 >>> 11);
    if (seen.has(h)) {
      q.dup++;
      return true;
    }
    seen.add(h);
    return false;
  }

  function workout(w) {
    const s = parseTime(w.startDate), e = parseTime(w.endDate);
    if (!s || !e || e.t < s.t) {
      q.badTime++;
      return;
    }
    w.sourceName = intern(w.sourceName);
    stat('Workout', w.sourceName, null, s.t);
    const type = intern((w.workoutActivityType ?? '').replace(/^HKWorkoutActivityType/, '') || 'Other');
    if (isDup('Workout', type, w.sourceName, s.t, e.t)) {
      return;
    }
    const o = (tz === 'taipei' ? 480 : s.off) * 60;
    const num = (v, f) => (v !== undefined && Number.isFinite(Number(v)) && f !== undefined ? Number(v) * f : null);
    // 優先使用匯出 duration
    const dur = num(w.duration, { min: 1, s: 1 / 60, hr: 60 }[w.durationUnit ?? 'min']) ?? (e.t - s.t) / 60;
    const km = num(w.totalDistance, U.km[w.totalDistanceUnit]) ?? (w.stats.dist ? num(w.stats.dist.sum, U.km[w.stats.dist.unit]) : null);
    const kcal = num(w.totalEnergyBurned, U.kcal[w.totalEnergyBurnedUnit]) ?? (w.stats.energy ? num(w.stats.energy.sum, U.kcal[w.stats.energy.unit]) : null);
    const hs = w.stats.hr;
    const hr = hs && /count\/min/.test(hs.unit ?? '') ? { avg: num(hs.average, 1), min: num(hs.minimum, 1), max: num(hs.maximum, 1) } : null;
    workouts.push({ type, src: w.sourceName ?? '', start: s.t, end: e.t, off: o, day: Math.floor((s.t + o) / D), dur, km, kcal, hr });
  }

  // 把心率樣本配到每次運動：優先用與運動同來源的樣本；每筆的權重＝到下一筆的秒數（上限 60 秒，並裁在運動結束前）
  // 結果只留平均、最低、最高、每 bpm 的秒數（hist 扁平 [bpm, 秒, ...]）與最多 120 點的曲線，原始樣本不保存
  function attachHeartRate() {
    const buf = hrBuf.subarray(0, hrN);
    buf.sort();
    const lower = (x) => {
      let a = 0, b = buf.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (buf[m] < x) {
          a = m + 1;
        } else {
          b = m;
        }
      }
      return a;
    };
    for (const w of workouts) {
      let ts = [], bs = [], ss = [];
      for (let i = lower(w.start * 65536); i < buf.length; i++) {
        const t = Math.floor(buf[i] / 65536);
        if (t > w.end) {
          break;
        }
        const rest = buf[i] - t * 65536;
        ts.push(t);
        ss.push(rest >> 8);
        bs.push(rest & 255);
      }
      const sid = hrSrc.get(w.src);
      if (sid !== undefined && ss.includes(sid)) {
        const keep = ss.map((x) => x === sid);
        ts = ts.filter((_, i) => keep[i]);
        bs = bs.filter((_, i) => keep[i]);
      }
      const n = ts.length, stat = w.hr;
      if (n < 3) {
        w.hr = stat ? { ...stat, n: 0, hist: null, curve: null } : null;
        continue;
      }
      const hist = new Map();
      let sum = 0, tot = 0, lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const wt = Math.max(0, Math.min((i + 1 < n ? ts[i + 1] : w.end) - ts[i], 60));
        hist.set(bs[i], (hist.get(bs[i]) ?? 0) + wt);
        sum += bs[i] * wt;
        tot += wt;
        lo = Math.min(lo, bs[i]);
        hi = Math.max(hi, bs[i]);
      }
      const span = Math.max(1, w.end - w.start), nb = Math.min(120, Math.max(2, Math.floor(span / 15)), Math.ceil(n / 2)); // 分段不多於樣本數的一半，避免稀疏樣本出現大量空格
      const acc = Array.from({ length: nb }, () => [0, 0]);
      for (let i = 0; i < n; i++) {
        const b = Math.min(nb - 1, Math.floor(((ts[i] - w.start) / span) * nb));
        acc[b][0] += bs[i];
        acc[b][1]++;
      }
      w.hr = {
        avg: stat?.avg ?? Math.round((tot ? sum / tot : bs.reduce((a, x) => a + x, 0) / n) * 10) / 10,
        min: stat?.min ?? lo,
        max: stat?.max ?? hi,
        n,
        hist: [...hist].sort((a, b) => a[0] - b[0]).flatMap(([b, sec]) => [b, Math.round(sec)]),
        curve: { step: span / nb, v: acc.map(([a, c]) => (c ? Math.round(a / c) : null)) },
      };
    }
    hrBuf = null;
  }

  function summary(a) {
    const d = parseTime((a.dateComponents ?? '') + ' 00:00:00 +0000');
    if (!d) {
      q.badTime++;
      return;
    }
    stat('ActivitySummary', null, null, d.t);
    const n = (x) => (x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
    // 日期型摘要維持原日期
    rings[Math.floor(d.t / D)] = {
      move: n(a.activeEnergyBurned), moveGoal: n(a.activeEnergyBurnedGoal),
      moveTime: n(a.appleMoveTime), moveTimeGoal: n(a.appleMoveTimeGoal),
      exercise: n(a.appleExerciseTime), exerciseGoal: n(a.appleExerciseTimeGoal),
      stand: n(a.appleStandHours), standGoal: n(a.appleStandHoursGoal),
    };
  }

  return {
    open(name, body, self) {
      if (name === 'Record') {
        if (inCorr) {
          q.correlationChild++; // Correlation 子紀錄不重計
        } else {
          record(parseAttrs(body));
        }
      } else if (name === 'Workout') {
        curWorkout = { ...parseAttrs(body), stats: {} };
        if (self) {
          workout(curWorkout);
          curWorkout = null;
        }
      } else if (name === 'WorkoutStatistics' && curWorkout) {
        // WorkoutStatistics 只用於該次運動
        const a = parseAttrs(body);
        if (/Distance/.test(a.type)) {
          curWorkout.stats.dist ??= a;
        } else if (/ActiveEnergyBurned/.test(a.type)) {
          curWorkout.stats.energy = a;
        } else if (/HeartRate$/.test(a.type)) {
          curWorkout.stats.hr = a;
        }
      } else if (name === 'ActivitySummary') {
        summary(parseAttrs(body));
      } else if (name === 'Correlation') {
        if (!self) {
          inCorr++;
        }
        const a = parseAttrs(body), s = parseTime(a.startDate);
        if (s && a.type) {
          stat(intern(a.type), intern(a.sourceName), null, s.t);
        }
      } else if (name === 'ExportDate') {
        exportT = parseTime(parseAttrs(body).value);
      } else if (name === 'Me') {
        // 只為了估算年齡；生日本身不保存
        birth = /^(\d{4})-(\d\d)-(\d\d)/.exec(parseAttrs(body).HKCharacteristicTypeIdentifierDateOfBirth ?? '');
      }
    },
    close(name) {
      if (name === 'Correlation') {
        inCorr = Math.max(0, inCorr - 1);
      } else if (name === 'Workout' && curWorkout) {
        workout(curWorkout);
        curWorkout = null;
      }
    },
    records: () => q.records,
    finish() {
      const group = (map) => {
        const out = {};
        for (const [k, v] of map) {
          const [type, d] = k.split('\u0001');
          (out[type] ??= {})[d] = v;
        }
        return out;
      };
      seen.clear();
      attachHeartRate();
      let age = null;
      if (birth && exportT) {
        age = Math.floor((exportT.t * 1000 - Date.UTC(+birth[1], birth[2] - 1, +birth[3])) / (365.2425 * 86400000));
        age = age >= 5 && age <= 110 ? age : null;
      }
      return { age, cum: finishCum(cum, q), sleep: finishSleep(sleep), meas: group(meas), events: group(events), workouts, rings, types: finishTypes(types), quality: q, exportT };
    },
  };
}

// 把一筆紀錄的數值依重疊秒數分到 24 個小時（a、b 為距當地午夜的秒數）
function addHours(hours, a, b, v) {
  const at = (t) => Math.max(0, Math.min(23, Math.floor(t / 3600)));
  if (b <= a) {
    hours[at(a)] += v;
    return;
  }
  for (let i = at(a); i <= at(b - 1); i++) {
    const from = i === at(a) ? a : i * 3600, to = i === at(b - 1) ? b : (i + 1) * 3600;
    hours[i] += (v * (to - from)) / (b - a);
  }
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
    const iv = [], hours = type === Q + 'StepCount' ? Array(24).fill(0) : null, midnight = d * D - arr.off;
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
      if (hours) {
        addHours(hours, r[0] - midnight, r[1] - midnight, r[2]);
      }
    }
    q.dup += dup;
    ((out[type] ??= {})[d] ??= {})[src] = { sum, union: len(union(iv)), n, dup, est: !!est, ...(hours && { hours }) };
  }
  return out;
}

const SLEEP_GAP = 3 * 3600; // 中間醒著不超過 3 小時，仍算同一段睡眠
const NOON_GAP = 1800; // 跨過中午時，醒著不超過 30 分鐘才算同一段；再久就當成起床後的午睡
const NAP_MAX = 3 * 3600;
const NAP_END = 6 * 3600; // 從中午起算，即 18:00

// 把睡著的區間分段，回傳最長一段的 [起, 訖]。整天只有 18:00 前結束、不到 3 小時的一段時視為午睡（晚上沒戴錶），回傳 null
function mainSleep(asleep, off) {
  let best = null, cur = null;
  for (let i = 0; i < asleep.length; i += 2) {
    const [a, b] = [asleep[i], asleep[i + 1]];
    if (cur && a - cur.b <= SLEEP_GAP) {
      cur.b = b;
      cur.n += b - a;
    } else {
      cur = { a, b, n: b - a };
    }
    if (!best || cur.n > best.n) {
      best = cur;
    }
  }
  if (!best) {
    return null;
  }
  const fromNoon = (((best.a + off - D / 2) % D) + D) % D;
  return best.n < NAP_MAX && fromNoon + best.b - best.a <= NAP_END ? null : [best.a, best.b];
}

// 各分期的區間聯集，以及睡著（扣除清醒）的區間
function sleepStages(iv) {
  const by = [[], [], [], [], [], []];
  for (let i = 0; i < iv.length; i += 3) {
    by[iv[i + 2]].push(iv[i], iv[i + 1]);
  }
  const all = by.map(union);
  return { all, asleep: subtract(union(all.slice(1, 5).flat()), all[5]) };
}

// 睡過中午：把隔天開頭接續的睡眠移回這一晚。until／since 記下交界時刻，單日明細用同一個範圍
function joinPastNoon(x, next) {
  const before = sleepStages(x.iv).asleep.at(-1), rest = sleepStages(next.iv).asleep;
  let end = before;
  for (let i = 0; i < rest.length && rest[i] - end <= NOON_GAP; i += 2) {
    end = rest[i + 1];
  }
  if (before === undefined || end === before) {
    return;
  }
  const keep = [];
  for (let i = 0; i < next.iv.length; i += 3) {
    (next.iv[i] < end ? x.iv : keep).push(...next.iv.slice(i, i + 3));
  }
  next.iv = keep;
  x.until = next.since = end;
}

// 一晚只算最長的一段睡眠（asleep、分期、入睡與醒來時刻都是）；同一天其他時段睡著的分鐘數（例如午睡）另列在 other
export function sleepNight(iv, off) {
  const { all, asleep: allAsleep } = sleepStages(iv);
  const [from, to] = mainSleep(allAsleep, off) ?? [0, 0];
  const clip = (u) => subtract(u, [-Infinity, from, to, Infinity]);
  // 在床與清醒可能在睡著之前或醒來之後，取主要睡眠前後 3 小時內的整段
  const near = (u) => u.filter((_, i) => u[i - (i % 2)] <= to + SLEEP_GAP && u[i - (i % 2) + 1] >= from - SLEEP_GAP);
  const [core, deep, rem] = all.slice(2, 5).map(clip), inBed = near(all[0]), awake = near(all[5]), asleep = clip(allAsleep);
  const staged = [core, deep, rem];
  const excl = staged.map((u, i) => subtract(subtract(u, union(staged.filter((_, j) => j !== i).flat())), awake));
  const exclLen = excl.map(len);
  const stagedLen = len(subtract(union(staged.flat()), awake));
  const m = (x) => x / 60;
  return {
    asleep: m(len(asleep)),
    other: m(len(allAsleep) - len(asleep)),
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
  const nights = [...sleep].map(([k, x]) => [...k.split('\u0001'), x]).sort((a, b) => a[1] - b[1]);
  for (const [src, n, x] of nights) {
    const next = sleep.get(src + '\u0001' + (+n + 1));
    if (next) {
      joinPastNoon(x, next);
    }
    if (x.iv.length) {
      (out[n] ??= {})[src] = { ...sleepNight(x.iv, x.off), off: x.off, since: x.since, until: x.until };
    }
  }
  return out;
}

function finishTypes(types) {
  return [...types].map(([type, s]) => ({
    type,
    name: CATALOG[type]?.name ?? null,
    status: CATALOG[type] ? 'supported' : 'unknown',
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
  await streamMain(blob, main, agg, onProgress);
  onProgress({ phase: 'agg' });
  const r = agg.finish();
  return { ...r, tz, attachments: countAttachments(entries), mainName: main.name, mainBytes: main.us };
}

// 單日明細：重掃主檔，取出某類型在某日（睡眠為某晚）的原始紀錄與納入／排除原因
export const SCAN_LIMIT = 20000;
export async function scanDay(blob, { type, day, tz = 'record', pick = null, since, until }, onProgress = () => {}) {
  const def = CATALOG[type] ?? { kind: 'unknown' };
  const rows = [];
  const keys = new Set();
  let records = 0, inCorr = 0, truncated = false;
  const handler = {
    records: () => records,
    close(name) {
      if (name === 'Correlation') {
        inCorr = Math.max(0, inCorr - 1);
      }
    },
    open(name, body, self) {
      if (name === 'Correlation' && !self) {
        inCorr++;
      }
      if (name !== 'Record' || inCorr) {
        return;
      }
      records++;
      if (body.indexOf(type) < 0) {
        return; // 快速略過其他類型
      }
      const a = parseAttrs(body);
      if (a.type !== type) {
        return;
      }
      const s = parseTime(a.startDate), e = a.endDate ? parseTime(a.endDate) : s;
      if (!s || !e || e.t < s.t) {
        return;
      }
      const o = (tz === 'taipei' ? 480 : s.off) * 60;
      let ws, we;
      if (def.kind === 'sleep') {
        const noon = (day - 1) * D + 43200 - o;
        ws = since ?? noon; // 睡過中午時，與日彙總用同一個交界
        we = until ?? noon + D;
      } else {
        ws = day * D - o;
        we = ws + D;
      }
      const overlaps = def.kind === 'sum' || def.kind === 'dur' || def.kind === 'sleep';
      const inside = s.t >= ws && s.t < we;
      if (!(inside || (overlaps && e.t > ws && s.t < we))) {
        return;
      }
      if (rows.length >= SCAN_LIMIT) {
        truncated = true;
        return;
      }
      const src = a.sourceName || '（未標示來源）';
      let value = null, part = null, status = '納入';
      if (def.kind === 'sleep') {
        value = SLEEP[a.value] ?? a.value;
        if (!SLEEP[a.value]) {
          status = '數值錯誤';
        }
      } else if (def.kind === 'dur') {
        value = (e.t - s.t) / 60;
      } else if (def.kind === 'event' || def.kind === 'unknown') {
        value = a.value ?? null;
      } else {
        value = convert(def, a.unit, a.value);
        if (value === undefined) {
          status = '單位不支援';
          value = null;
        } else if (!Number.isFinite(value)) {
          status = '數值錯誤';
          value = null;
        }
      }
      if ((def.kind === 'sum' || def.kind === 'dur') && value != null) {
        const a2 = Math.max(s.t, ws), b2 = Math.min(e.t, we);
        part = e.t === s.t ? value : (value * (b2 - a2)) / (e.t - s.t);
      }
      const key = [src, a.device, s.t, e.t, a.unit, a.value].join('\u0001');
      if (status === '納入' && keys.has(key)) {
        status = '重複';
      }
      keys.add(key);
      if (status === '納入' && pick && pick !== src && (def.kind === 'sum' || def.kind === 'dur' || def.kind === 'sleep')) {
        status = '非採用來源';
      }
      rows.push({ start: s.t, end: e.t, off: o, src, unit: a.unit ?? '', raw: a.value ?? '', value, part, status });
    },
  };
  const entries = await readZipDirectory(blob);
  await streamMain(blob, pickMain(entries), handler, onProgress);
  rows.sort((x, y) => x.start - y.start || x.end - y.end);
  return { rows, truncated };
}

async function streamMain(blob, main, agg, onProgress) {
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
  let next = 0, lastYield = Date.now();
  onProgress({ phase: 'xml', bytes: 0, total: main.us, records: 0 });
  for await (const c of streamEntryText(blob, main)) {
    scanner.feed(c.text);
    // 定期讓出事件迴圈：否則瀏覽器的 worker.terminate() 要等約 2 秒才強制中止
    if (Date.now() - lastYield > 50) {
      await new Promise((r) => setTimeout(r, 0));
      lastYield = Date.now();
    }
    if (c.bytes >= next) {
      next = c.bytes + main.us / 200;
      onProgress({ phase: 'xml', bytes: c.bytes, total: main.us, records: agg.records() });
    }
  }
  if (root !== 2) {
    throw new UserError('XML 內容中斷（缺少結尾 </HealthData>），結果不予顯示。');
  }
}
