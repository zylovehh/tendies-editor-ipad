// 加视频抽帧用的帧率工具。
// 规则（大哥定）：抽帧按所选档位取帧；视频本身帧率低于所选档位，就按原帧率抽，不硬升，
// 避免对低帧率视频抽出重复帧、白白撑大包。

// 估视频原帧率：播一小段，用 requestVideoFrameCallback 的 mediaTime / presentedFrames 算。
// 拿不到（浏览器不支持、超时、播不起来）就回 null，调用方按所选档位抽，不硬等。
export async function estimateVideoFps(video: HTMLVideoElement): Promise<number | null> {
  try {
    const rVFC = (video as unknown as { requestVideoFrameCallback?: (cb: (now: number, meta: unknown) => void) => number }).requestVideoFrameCallback;
    if (typeof rVFC !== 'function') return null;
    return await new Promise<number | null>((resolve) => {
      let first: { t: number; f: number } | null = null;
      let settled = false;
      const done = (v: number | null) => { if (!settled) { settled = true; resolve(v); } };
      const timer = setTimeout(() => done(null), 600);
      const cb = (_now: number, meta: unknown) => {
        const m = (meta || {}) as { mediaTime?: unknown; presentedFrames?: unknown };
        const t = Number(m.mediaTime);
        const f = Number(m.presentedFrames);
        if (!Number.isFinite(t) || !Number.isFinite(f)) { clearTimeout(timer); done(null); return; }
        if (!first) {
          first = { t, f };
          try { rVFC.call(video, cb); } catch { clearTimeout(timer); done(null); }
          return;
        }
        if (t > first.t && f > first.f) {
          clearTimeout(timer);
          done((f - first.f) / (t - first.t));
        } else {
          try { rVFC.call(video, cb); } catch { clearTimeout(timer); done(null); }
        }
      };
      try { rVFC.call(video, cb); } catch { clearTimeout(timer); done(null); }
    });
  } catch {
    return null;
  }
}

// 取抽帧帧率：原帧率低于所选档位就按原帧率抽（四舍五入到整数帧）；拿不到原帧率就按所选档位抽。
export function capExtractionFps(selectedFps: number, nativeFps: number | null): number {
  if (typeof nativeFps === 'number' && Number.isFinite(nativeFps) && nativeFps > 0) {
    return Math.max(1, Math.min(selectedFps, Math.round(nativeFps)));
  }
  return selectedFps;
}
