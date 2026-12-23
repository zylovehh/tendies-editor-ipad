// 查看器录制视频管理：录好的视频存进项目 recordings/ 下（带时间戳，不覆盖旧的），
// 索引 recordings/index.json 记时间、大小和当前 preview.mp4 是哪一份录的。
// 分享壁纸仍发 preview.mp4（最新录的那份），删掉它对应的录制时自动换成次新的一份，
// 没有剩余录制就删掉 preview.mp4，免得分享发已删文件。
import { nsSave, nsList, nsDelete, nsLoadBytesIfExists, nsLoadTextIfExists } from "@/lib/native-storage";
import { isNativeLocalAvailable, nativeLocalList } from "@/lib/local-storage-bridge";

export type ViewerVideo = {
  path: string; // 项目内相对路径，如 recordings/20261215-091730.mp4 或 preview.mp4
  createdAt: number; // 毫秒时间戳，旧文件解析不到就 0
  size: number; // 字节，0 = 未知
  legacy?: boolean; // 老版只有 preview.mp4、没有 recordings 记录时为 true
};

type VideoIndex = {
  items: { path: string; createdAt: number; size: number }[];
  previewSource: string | null;
};

const INDEX_PATH = "recordings/index.json";

function stampName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function parseStamp(path: string): number {
  const m = path.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/);
  if (!m) return 0;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return d.getTime();
}

async function loadIndex(projectId: string): Promise<VideoIndex> {
  try {
    const text = await nsLoadTextIfExists(projectId, INDEX_PATH);
    if (text) {
      const j = JSON.parse(text);
      if (j && Array.isArray(j.items)) {
        return { items: j.items, previewSource: typeof j.previewSource === "string" ? j.previewSource : null };
      }
    }
  } catch { /* 索引坏了就当没有，按文件列表重建 */ }
  return { items: [], previewSource: null };
}

async function saveIndex(projectId: string, index: VideoIndex): Promise<void> {
  await nsSave(projectId, INDEX_PATH, JSON.stringify(index));
}

// 录完存一份到 recordings/，同时更新 preview.mp4 供分享壁纸用。返回存好的路径。
export async function addRecording(projectId: string, blob: Blob): Promise<string> {
  const now = new Date();
  const path = `recordings/${stampName(now)}.mp4`;
  // 大视频不做整文件读回校验：原生桥写盘成功才回 true，读回整份 mp4 又慢又容易超时，
  // 一旦超时抛错，文件其实已写好、索引却没写上，视频列表里就找不到这份录制。
  await nsSave(projectId, path, blob, { verify: false });
  await nsSave(projectId, "preview.mp4", blob, { verify: false });
  const index = await loadIndex(projectId);
  index.items = index.items.filter((i) => i.path !== path);
  index.items.push({ path, createdAt: now.getTime(), size: blob.size });
  index.previewSource = path;
  await saveIndex(projectId, index);
  return path;
}

// 列出本壁纸所有录制视频（新到旧）。索引和实际文件对一遍：
// 文件没了的条目去掉；索引里没有的 recordings/*.mp4 补上；
// 一份录制都没有但有老 preview.mp4 时，把它作为一条列出来。
export async function listVideos(projectId: string): Promise<ViewerVideo[]> {
  // 列文件两条路都走并合并：桥接 list 是项目列表一直在用的已验证通道，
  // fetch 的 storage/list 单独失败时不能把已录视频藏起来（此前只走 fetch，失败就空列表）。
  const [index, bridgeFiles, fetchFiles] = await Promise.all([
    loadIndex(projectId),
    isNativeLocalAvailable() ? nativeLocalList(projectId).catch(() => [] as string[]) : Promise.resolve([] as string[]),
    nsList(projectId).catch(() => [] as string[]),
  ]);
  const files = Array.from(new Set([...bridgeFiles, ...fetchFiles]));
  const fileSet = new Set(files);
  const byPath = new Map<string, ViewerVideo>();
  for (const item of index.items) {
    if (fileSet.size === 0 || fileSet.has(item.path)) {
      byPath.set(item.path, { path: item.path, createdAt: item.createdAt || parseStamp(item.path), size: item.size || 0 });
    }
  }
  for (const f of files) {
    if (/^recordings\/.+\.mp4$/i.test(f) && !byPath.has(f)) {
      byPath.set(f, { path: f, createdAt: parseStamp(f), size: 0 });
    }
  }
  const videos = Array.from(byPath.values()).sort((a, b) => b.createdAt - a.createdAt);
  if (videos.length === 0 && fileSet.has("preview.mp4")) {
    videos.push({ path: "preview.mp4", createdAt: 0, size: 0, legacy: true });
  }
  // 两条列目录通道都失败时，直接探一次 preview.mp4 在不在，别把已录的藏成空列表。
  if (videos.length === 0 && files.length === 0) {
    try {
      const bytes = await nsLoadBytesIfExists(projectId, "preview.mp4");
      if (bytes && bytes.byteLength > 0) {
        videos.push({ path: "preview.mp4", createdAt: 0, size: bytes.byteLength, legacy: true });
      }
    } catch { /* 探不到就维持空列表 */ }
  }
  // 大小未知的读一次字节数补上（条数少，不费事）。
  for (const v of videos) {
    if (!v.size) {
      try {
        const bytes = await nsLoadBytesIfExists(projectId, v.path);
        if (bytes) v.size = bytes.byteLength;
      } catch { /* 补不上就显示未知 */ }
    }
  }
  return videos;
}

// 删除一份录制。若删的是 preview.mp4 当前对应的那份，
// preview.mp4 换成次新的一份；没有剩余就连 preview.mp4 一起删。
export async function deleteVideo(projectId: string, path: string): Promise<void> {
  const index = await loadIndex(projectId);
  await nsDelete(projectId, path);
  index.items = index.items.filter((i) => i.path !== path);
  if (path === "preview.mp4") {
    index.previewSource = null;
  } else if (index.previewSource === path) {
    const rest = [...index.items].sort((a, b) => b.createdAt - a.createdAt);
    let replaced = false;
    for (const next of rest) {
      const bytes = await nsLoadBytesIfExists(projectId, next.path).catch(() => null);
      if (bytes) {
        try {
          await nsSave(projectId, "preview.mp4", new Blob([bytes], { type: "video/mp4" }));
          index.previewSource = next.path;
          replaced = true;
        } catch { /* 换不上就继续试下一份 */ }
        if (replaced) break;
      }
    }
    if (!replaced) {
      index.previewSource = null;
      await nsDelete(projectId, "preview.mp4").catch(() => {});
    }
  }
  await saveIndex(projectId, index).catch(() => {});
}

export function formatVideoTime(createdAt: number): string {
  if (!createdAt) return "之前录的";
  const d = new Date(createdAt);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatVideoSize(size: number): string {
  if (!size) return "";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
