// 產生約 18 個月、涵蓋多數頁籤的虛構展示檔（試用介面與截圖用）。
// 用法：node tools/demo.mjs <輸出.zip>
import fs from 'node:fs';
import { buildZip, xmlDoc } from './synth.mjs';

const out = process.argv[2];
if (!out) {
  console.error('用法：node tools/demo.mjs <輸出.zip>');
  process.exit(1);
}
const p = (n) => String(n).padStart(2, '0');
const ts = (t) => {
  const d = new Date((t + 28800) * 1000);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00 +0800`;
};
let seed = 7;
const r = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const Q = 'HKQuantityTypeIdentifier';
const R = (type, src, a, b, v, u) => ` <Record type="${Q}${type}" sourceName="${src}" unit="${u}" startDate="${ts(a)}" endDate="${ts(b)}" value="${v}"/>`;
const SL = (a, b, v) => ` <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Apple Watch" startDate="${ts(a)}" endDate="${ts(b)}" value="HKCategoryValueSleepAnalysis${v}"/>`;
const lines = [];
// 2025/01/01 起約 18 個月，讓「今年」與「去年同期」都有資料
for (let d = 0; d < 544; d++) {
  const base = Date.UTC(2025, 0, 1) / 1000 - 28800 + d * 86400;
  if (r() < 0.08) {
    continue;
  }
  for (let h = 8; h < 21; h++) {
    const t = base + h * 3600;
    lines.push(R('StepCount', 'iPhone', t, t + 1800, Math.round(r() * 500), 'count'));
    lines.push(R('StepCount', 'Apple Watch', t, t + 3000, Math.round(r() * 700), 'count'));
    lines.push(R('DistanceWalkingRunning', 'Apple Watch', t, t + 3000, (r() * 0.5).toFixed(3), 'km'));
    lines.push(R('ActiveEnergyBurned', 'Apple Watch', t, t + 3000, (r() * 30).toFixed(2), 'kcal'));
    lines.push(R('AppleExerciseTime', 'Apple Watch', t, t + 600, Math.round(r() * 5), 'min'));
    lines.push(R('AppleStandTime', 'Apple Watch', t, t + 600, Math.round(r() * 6), 'min'));
  }
  for (let i = 0; i < 40; i++) {
    const t = base + Math.floor(r() * 86000);
    lines.push(R('HeartRate', 'Apple Watch', t, t, Math.round(55 + r() * 60), 'count/min'));
  }
  lines.push(R('RestingHeartRate', 'Apple Watch', base + 72000, base + 72000, Math.round(58 + r() * 6), 'count/min'));
  lines.push(R('HeartRateVariabilitySDNN', 'Apple Watch', base + 10800, base + 10800, Math.round(30 + r() * 40), 'ms'));
  lines.push(R('OxygenSaturation', 'Apple Watch', base + 14400, base + 14400, (0.94 + r() * 0.05).toFixed(2), '%'));
  lines.push(R('RespiratoryRate', 'Apple Watch', base + 14400, base + 14400, (13 + r() * 3).toFixed(1), 'count/min'));
  lines.push(R('WalkingSpeed', 'iPhone', base + 36000, base + 36000, (4 + r()).toFixed(2), 'km/hr'));
  lines.push(R('HeadphoneAudioExposure', 'iPhone', base + 32400, base + 34200, Math.round(60 + r() * 25), 'dBASPL'));
  if (d % 7 === 0) {
    lines.push(R('BodyMass', 'Scale', base + 25200, base + 25200, (150 - d * 0.05).toFixed(1), 'lb'));
    lines.push(R('BodyFatPercentage', 'Scale', base + 25200, base + 25200, (0.23 - d * 0.0002).toFixed(4), '%'));
    lines.push(R('VO2Max', 'Apple Watch', base + 64800, base + 64800, (40 + r() * 2).toFixed(1), 'mL/min·kg'));
  }
  const st = base - 3600 * (1 + r() * 1.5);
  lines.push(SL(st - 1200, base + 25200, 'InBed'), SL(st, base + 3600, 'AsleepCore'), SL(base + 3600, base + 7200, 'AsleepDeep'), SL(base + 7200, base + 10800, 'AsleepCore'));
  // 約每 9 晚一次手錶半夜沒電：紀錄停在 03:00，用來檢查中斷夜不會把作息數字拉偏
  if (d % 9 !== 4) {
    lines.push(SL(base + 10800, base + 11700, 'Awake'), SL(base + 11700, base + 14400, 'AsleepREM'), SL(base + 14400, base + 23400, 'AsleepCore'));
  }
  // 三分之二的日子有午睡：用來檢查午睡不會被當成晚上的入睡時間
  if (d % 3 !== 1) {
    lines.push(SL(base + 45600, base + 47700, 'AsleepCore'));
  }
  if (d % 3 === 0) {
    const wt = ['Running', 'Walking', 'Running', 'HighIntensityIntervalTraining', 'Walking', 'FunctionalStrengthTraining', 'Running', 'PaddleSports'][(d / 3) % 8];
    lines.push(` <Workout workoutActivityType="HKWorkoutActivityType${wt}" duration="${30 + Math.round(r() * 20)}" durationUnit="min" sourceName="Apple Watch" startDate="${ts(base + 64800)}" endDate="${ts(base + 67000)}">`,
      `  <WorkoutStatistics type="${Q}DistanceWalkingRunning" sum="${(3 + r() * 3).toFixed(2)}" unit="km"/>`,
      `  <WorkoutStatistics type="${Q}ActiveEnergyBurned" sum="${Math.round(200 + r() * 150)}" unit="kcal"/>`, ' </Workout>');
    // 跑步與步行：每分鐘一筆距離（含起跑慢、中段快、結尾慢）
    if (wt === 'Running' || wt === 'Walking') {
      const base0 = wt === 'Running' ? 330 : 660;
      for (let t = 0; t < 2200; t += 60) {
        const f = t / 2200, pace = base0 * (f < 0.15 ? 1.25 : f > 0.85 ? 1.2 : f > 0.5 && f < 0.7 ? 0.88 : 1) * (1 + (r() - 0.5) * 0.08);
        lines.push(R('DistanceWalkingRunning', 'Apple Watch', base + 64800 + t, base + 64800 + t + 60, (60 / pace).toFixed(4), 'km'));
      }
    }
    // 運動期間每 30 秒一筆心率：暖身 → 穩定 → 衝刺 → 緩和
    const peak = 150 + r() * 25;
    for (let t = 0; t <= 2200; t += 30) {
      const f = t / 2200, lvl = f < 0.15 ? 0.55 + f * 2 : f < 0.7 ? 0.8 : f < 0.85 ? 0.95 : 0.7;
      lines.push(R('HeartRate', 'Apple Watch', base + 64800 + t, base + 64800 + t, Math.round(peak * lvl + (r() - 0.5) * 8), 'count/min'));
    }
  }
  const dc = new Date((base + 28800) * 1000).toISOString().slice(0, 10);
  lines.push(` <ActivitySummary dateComponents="${dc}" activeEnergyBurned="${Math.round(300 + r() * 300)}" activeEnergyBurnedGoal="450" activeEnergyBurnedUnit="kcal" appleExerciseTime="${Math.round(10 + r() * 40)}" appleExerciseTimeGoal="30" appleStandHours="${Math.round(8 + r() * 6)}" appleStandHoursGoal="12"/>`);
  if (d % 11 === 0) {
    lines.push(` <Record type="HKCategoryTypeIdentifierHighHeartRateEvent" sourceName="Apple Watch" startDate="${ts(base + 40000)}" endDate="${ts(base + 40600)}" value="HKCategoryValueNotApplicable"/>`);
  }
}
fs.writeFileSync(out, buildZip([['apple_health_export/export.xml', xmlDoc(lines.join('\n'))]]));
console.log(`已產生 ${out}（${lines.length} 行，全為虛構資料）`);
