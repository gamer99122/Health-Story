import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStories, versus, hm, PLAIN, baselineSentence } from '../js/story.js';

const base = { when: '今年', cmp: '去年同期', days: 100 };
const steps = (v) => `${v} 步`;

test('比較措辭：多、少、差不多、沒有資料', () => {
  assert.equal(versus(5000, 4000, '去年同期', steps), '比去年同期多 1000 步');
  assert.equal(versus(4000, 5000, '去年同期', steps), '比去年同期少 1000 步');
  assert.equal(versus(5050, 5000, '去年同期', steps), '和去年同期差不多');
  assert.equal(versus(5000, null, '去年同期', steps), '去年同期沒有資料可比較');
  assert.equal(versus(5000, 4000, null, steps), '');
  assert.equal(versus(65, 60, '去年同期', (v) => `${v} 下`, ['高', '低']), '比去年同期高 5 下');
  assert.equal(hm(476), '7 小時 56 分');
  assert.equal(hm(45), '45 分');
});

test('沒有資料的主題整則略過，資料少時加註', () => {
  assert.deepEqual(buildStories(base), []);
  const s = buildStories({ ...base, steps: { valid: 30, mean: 4000, prev: null } });
  assert.equal(s.length, 1);
  assert.match(s[0].text, /去年同期沒有資料可比較/);
  assert.match(s[0].text, /只有 30 天有紀錄/);
});

test('各主題內容', () => {
  const s = buildStories({
    ...base,
    steps: { valid: 90, mean: 4562, prev: 4353, best: { date: '4/16', v: 6872 }, weekday: 4500, weekend: 4510 },
    energy: { valid: 90, mean: 554, prev: 485, weekday: 540, weekend: 600 },
    sleep: { valid: 90, med: 476, prev: 479, bed: '22:19', wake: '06:30' },
    workouts: { count: 55, prev: 56, dur: 2228, topName: '步行', topCount: 30 },
    rhr: { valid: 90, mean: 61, prev: 60 },
    weight: { n: 24, first: 66, last: 57.7, firstDate: '1/7', lastDate: '6/24', unit: 'kg' },
    rings: { all: 20, total: 165, rates: { move: 55, exercise: 47, stand: 45 }, best: { label: '4月', n: 6 } },
  });
  const text = Object.fromEntries(s.map((x) => [x.key, x.text]));
  assert.match(text.steps, /平均每天走 4,562 步，比去年同期多 209 步/);
  assert.match(text.steps, /週末和平日走得差不多/);
  assert.match(text.energy, /平均每天活動消耗 554 kcal，比去年同期多 69 kcal。週末平均每天比平日多 60 kcal/);
  assert.match(text.sleep, /22:19 左右睡、06:30 左右起床，一晚大約睡 7 小時 56 分，和去年同期差不多/);
  assert.match(text.workouts, /最常做的是步行（30 次）/);
  assert.match(text.rhr, /和去年同期差不多/);
  assert.match(text.weight, /減少了 8.3 kg/);
  assert.match(text.rings, /有 20 天三個圓圈都完成/);
  assert.match(text.rings, /活動 55%、運動 47%、站立 45%/);
  assert.match(text.rings, /最多的是 4月（6 天）/);
  // 規格紅線：不判斷好壞、不給建議
  for (const x of s) {
    assert.doesNotMatch(x.text + x.title, BANNED);
  }
});

test('週末對平日：睡眠與運動的句子，缺資料時略過', () => {
  const mk = (sl, wo) => Object.fromEntries(buildStories({
    ...base,
    sleep: { valid: 90, med: 450, prev: 450, bed: '23:00', wake: '07:00', ...sl },
    workouts: { count: 40, prev: 40, dur: 2000, topName: '步行', topCount: 20, ...wo },
  }).map((x) => [x.key, x.text]));
  const more = mk({ weekday: 420, weekend: 480 }, { weekday: 0.2, weekend: 0.5 });
  assert.match(more.sleep, /週五、週六晚上一晚比平日多 1 小時/);
  assert.match(more.workouts, /週末平均每天比平日多 0\.3 次/);
  const less = mk({ weekday: 480, weekend: 450 }, {});
  assert.match(less.sleep, /週五、週六晚上一晚比平日少 30 分/);
  const same = mk({ weekday: 450, weekend: 452 }, { weekday: 0.3, weekend: 0.3 });
  assert.match(same.sleep, /週五、週六晚上和其他晚上睡得差不多/);
  assert.match(same.workouts, /週末和平日運動的次數差不多/);
  // 沒帶週末／平日（期間太短或晚數不足）就不出現這句
  const none = mk({ weekday: null, weekend: null }, { weekday: null, weekend: null });
  assert.doesNotMatch(none.sleep + none.workouts, /週末/);
  for (const t of [more.sleep, more.workouts, less.sleep, same.sleep, same.workouts]) {
    assert.doesNotMatch(t, BANNED);
  }
});

test('近 90 天對過去一年平均：多、少、差不多、沒有資料，且不含判斷用語', () => {
  const f = (v) => `${v} 步`;
  const line = (cur, prev) => baselineSentence('平均每天步數', f(cur), versus(cur, prev, '過去一年平均', f));
  assert.equal(line(9000, 8000), '平均每天步數 9000 步，比過去一年平均多 1000 步。');
  assert.equal(line(7000, 8000), '平均每天步數 7000 步，比過去一年平均少 1000 步。');
  assert.equal(line(8010, 8000), '平均每天步數 8010 步，和過去一年平均差不多。');
  assert.equal(line(8000, null), '平均每天步數 8000 步，過去一年平均沒有資料可比較。');
  assert.equal(baselineSentence('體重', '70 kg', ''), '體重 70 kg。');
  for (const x of [line(9000, 8000), line(7000, 8000), line(8010, 8000), line(8000, null)]) {
    assert.doesNotMatch(x, BANNED);
  }
});

const BANNED = /好|差(?!不多)|不足|過多|正常|異常|健康|應該|建議|風險|危險|注意|越高|越低/;

test('白話名稱與說明不含判斷用語', () => {
  for (const [k, v] of Object.entries(PLAIN)) {
    assert.ok(v.name && v.about, k);
    assert.doesNotMatch(v.name + v.about, BANNED, k);
  }
});

test('絕對門檻：百分點與溫度偏差', () => {
  const pp = (v) => `${v} 個百分點`;
  assert.equal(versus(97.2, 97.0, '去年同期', pp, ['高', '低'], 0.5), '和去年同期差不多');
  assert.equal(versus(23, 25, '去年同期', pp, ['高', '低'], 0.5), '比去年同期低 2 個百分點');
  assert.equal(versus(0.3, 0.1, '去年同期', (v) => `${v.toFixed(1)} °C`, ['高', '低'], 0.1), '比去年同期高 0.2 °C');
  assert.equal(versus(0.15, 0.1, '去年同期', (v) => `${v.toFixed(1)} °C`, ['高', '低'], 0.1), '和去年同期差不多');
});
