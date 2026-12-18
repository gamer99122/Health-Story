// 分析工作在背景執行緒；主執行緒以 terminate() 取消。
import { analyze, UserError } from './core.js';

self.onmessage = async ({ data: { job, file, tz } }) => {
  try {
    const result = await analyze(file, { tz, onProgress: (p) => self.postMessage({ job, type: 'progress', ...p }) });
    self.postMessage({ job, type: 'done', result });
  } catch (e) {
    let message = e instanceof UserError ? e.message : '分析失敗，請重試或重新輸出 ZIP。';
    if (e instanceof RangeError || /memory/i.test(e?.message ?? '')) {
      message = '記憶體不足，請關閉其他分頁或改用記憶體較大的電腦後重試。';
    }
    self.postMessage({ job, type: 'error', message });
  }
};
