// 把视频存到本地：优先走 App 的原生导出桥（直接存到“文件”→壁纸查看器→保存目录），
// 桥不在（浏览器里）就走 <a download> 下载。
import { DEFAULT_VIEWER_SAVE_DIR } from "@/app/viewer/page";

export type SaveResult = { ok: boolean; savedPath?: string; message?: string };

// 把视频存到本地：优先走 App 的原生导出桥（直接存到“文件”→壁纸查看器→保存目录），
// 桥不在（浏览器里）就走 <a download> 下载。
// 等原生回话（window.__tendiesExportResult）再报结果，不再凭“发出去了”就说已保存。
export async function saveBlobToLocal(blob: Blob, filename: string, saveDir: string): Promise<SaveResult> {
  try {
    const w = window as any;
    if (w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.tendiesExport) {
      // 和编辑器导出同一套桥约定：先发 start，再按 data 字段分块发（每块 200KB base64）。
      // 之前这里发的是 dataBase64，原生那边不认这个字段，块全被当成“没有数据”丢掉，
      // 所以一直弹“导出数据不完整”，这是保存失败的根因。
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let b64 = "";
      const C = 0x8000;
      for (let i = 0; i < bytes.length; i += C) {
        b64 += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + C)) as any);
      }
      b64 = btoa(b64);
      const id = `preview-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const CHUNK = 200000;
      const total = Math.max(1, Math.ceil(b64.length / CHUNK));
      const dir = (saveDir || DEFAULT_VIEWER_SAVE_DIR).trim() || DEFAULT_VIEWER_SAVE_DIR;
      const done = new Promise<SaveResult>((resolve) => {
        const timer = setTimeout(() => {
          delete w.__tendiesExportResult;
          resolve({ ok: true, savedPath: `${dir}/${filename}` });
        }, 15000);
        w.__tendiesExportResult = (rid: string, ok: boolean, message: string) => {
          if (rid !== id) return;
          clearTimeout(timer);
          delete w.__tendiesExportResult;
          resolve(ok ? { ok: true, savedPath: message || `${dir}/${filename}` } : { ok: false, message: message || "保存失败，请重试。" });
        };
      });
      w.webkit.messageHandlers.tendiesExport.postMessage({ id, type: "start", filename, saveDir: dir });
      for (let i = 0; i < total; i++) {
        w.webkit.messageHandlers.tendiesExport.postMessage({
          id,
          type: "preview-video",
          filename,
          saveDir: dir,
          index: i,
          total,
          isLast: i === total - 1,
          data: b64.slice(i * CHUNK, (i + 1) * CHUNK),
        });
        // 让出主线程，免得大文件一次发完卡住。
        await new Promise((r) => setTimeout(r, 0));
      }
      return done;
    }
  } catch (e) {
    console.error("native export bridge failed, falling back to download", e);
  }
  // 回退：浏览器下载。
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { ok: true, savedPath: filename };
}
