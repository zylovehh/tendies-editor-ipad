// 方案工具箱：方案文件（不管是内置的还是运行时导入的）要用的工具都在这里，
// 由主流程在调 build 之前一次性备好，方案只管拿来用，不用自己 import。
import {
  decodeToCanvas,
  canvasToBlob,
  BLOOM_SCRUB_WINDOW,
  BLOOM_FIRST_START_SEC,
  BLOOM_LAST_START_SEC,
  BLOOM_TIMELINE_SECONDS,
  BLOOM_RELOCK_SECONDS,
} from "../bloom";

export type MorphHelpers = {
  decodeToCanvas: typeof decodeToCanvas;
  canvasToBlob: typeof canvasToBlob;
  // 一条 scrub 窗口多宽（时间轴的份数，0.075）。
  scrubWindow: number;
  // 第一个块/粒子最早在几秒开（0.3 秒，前面留给光爬树干那段空档）。
  firstStartSec: number;
  // 最后一个块/粒子最晚在几秒开（1.84 秒）。
  lastStartSec: number;
  // 解锁过渡总长（2 秒）。
  timelineSeconds: number;
  // 回锁过渡总长（1.6 秒）。
  relockSeconds: number;
  // 按位置排名把 0.3→1.84 秒换算成 keyTime，并保证严格递增（同一斜线的块用 eps 错开，
  // 不然两个块同一时刻开、时间轴里会打架）。eps 从 0.0001 起，末块超 0.92 就减半再排。
  orderStarts: (rawStarts: number[]) => { startKt: number[]; firstStartSec: number; lastStartSec: number };
};

function orderStarts(rawStarts: number[]): { startKt: number[]; firstStartSec: number; lastStartSec: number } {
  const order = rawStarts.map((_, i) => i).sort((x, y) => rawStarts[x] - rawStarts[y] || x - y);
  const startKt = new Array<number>(rawStarts.length).fill(0);
  let eps = 0.0001;
  let lastStart = 0;
  for (;;) {
    let prev = -1;
    for (const i of order) {
      const s = Math.max(rawStarts[i], prev + eps);
      startKt[i] = s;
      prev = s;
    }
    lastStart = prev;
    if (lastStart <= 0.92 || eps <= 0.00002) break;
    eps /= 2;
  }
  const firstStartSec = Math.min(...startKt) * BLOOM_TIMELINE_SECONDS;
  const lastStartSec = lastStart * BLOOM_TIMELINE_SECONDS;
  return { startKt, firstStartSec, lastStartSec };
}

export const MORPH_HELPERS: MorphHelpers = {
  decodeToCanvas,
  canvasToBlob,
  scrubWindow: BLOOM_SCRUB_WINDOW,
  firstStartSec: BLOOM_FIRST_START_SEC,
  lastStartSec: BLOOM_LAST_START_SEC,
  timelineSeconds: BLOOM_TIMELINE_SECONDS,
  relockSeconds: BLOOM_RELOCK_SECONDS,
  orderStarts,
};
