"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Download, Share2, Trash2, X, ChevronLeft, Film } from "lucide-react";
import { listVideos, deleteVideo, formatVideoTime, formatVideoSize, type ViewerVideo } from "@/lib/viewer-videos";
import { nsLoadBytesIfExists } from "@/lib/native-storage";
import { saveBlobToLocal } from "@/lib/viewer-save";
import { getViewerSaveDir } from "@/app/viewer/page";

// 查看器录制视频管理：列表（时间+大小）→ 点开在 App 里播放预览 → 保存/删除/分享。
// 保存走原生导出桥存到“文件”保存目录；分享走原生分享桥只发这个视频；
// 删除先点一次变“确认删除”再点才真删（App 里系统确认框不一定弹得出来）。
export function ViewerVideosPanel({
  projectId,
  wallpaperName,
  initialPath,
  onClose,
}: {
  projectId: string;
  wallpaperName: string;
  initialPath?: string | null;
  onClose: () => void;
}) {
  const [videos, setVideos] = useState<ViewerVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [playing, setPlaying] = useState<ViewerVideo | null>(null);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const urlRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listVideos(projectId);
      setVideos(list);
      return list;
    } catch {
      setStatus("读取视频列表失败，请重试。");
      return [];
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const openVideo = useCallback(async (video: ViewerVideo) => {
    setPlaying(video);
    setConfirmDelete(null);
    setStatus("");
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPlayUrl(null);
    try {
      const bytes = await nsLoadBytesIfExists(projectId, video.path);
      if (!bytes) {
        setStatus("这个视频文件找不到了，可能已被删掉。");
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      urlRef.current = url;
      setPlayUrl(url);
    } catch {
      setStatus("打开视频失败，请重试。");
    }
  }, [projectId]);

  useEffect(() => {
    (async () => {
      const list = await refresh();
      if (initialPath) {
        const target = list.find((v) => v.path === initialPath) || { path: initialPath, createdAt: Date.now(), size: 0 };
        openVideo(target);
      }
    })();
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
    // 只在打开面板时跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const videoFilename = (video: ViewerVideo) => {
    const stamp = video.path.split("/").pop()?.replace(/\.mp4$/i, "") || "";
    return video.legacy ? `${wallpaperName}.mp4` : `${wallpaperName}-${stamp}.mp4`;
  };

  const saveVideo = async (video: ViewerVideo) => {
    if (busy) return;
    setBusy(true);
    setStatus("正在保存…");
    try {
      const bytes = await nsLoadBytesIfExists(projectId, video.path);
      if (!bytes) {
        setStatus("保存失败：视频文件找不到了。");
        return;
      }
      const result = await saveBlobToLocal(new Blob([bytes], { type: "video/mp4" }), videoFilename(video), getViewerSaveDir());
      setStatus(result.ok ? `已保存：${result.savedPath || videoFilename(video)}` : result.message || "保存失败，请重试。");
    } catch {
      setStatus("保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  };

  const shareVideo = (video: ViewerVideo) => {
    const handler = (window as any)?.webkit?.messageHandlers?.tendiesShare;
    if (!handler) {
      setStatus("分享失败：请在壁纸查看器 App 里打开再分享。");
      return;
    }
    handler.postMessage({
      type: "share",
      projectId,
      tendiesFile: null,
      videoFile: video.path,
      name: videoFilename(video).replace(/\.mp4$/i, ""),
    });
    setStatus("已弹出分享单。");
  };

  const removeVideo = async (video: ViewerVideo) => {
    if (confirmDelete !== video.path) {
      setConfirmDelete(video.path);
      setStatus("再点一次“确认删除”就删掉这个视频。");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await deleteVideo(projectId, video.path);
      setConfirmDelete(null);
      setStatus("已删除。");
      if (playing?.path === video.path) {
        setPlaying(null);
        setPlayUrl(null);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
      await refresh();
    } catch {
      setStatus("删除失败，请重试。");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const actionButtons = (video: ViewerVideo, big = false) => (
    <div className={`flex items-center gap-2 ${big ? "justify-center" : ""}`}>
      <button
        className="viewer-pill-btn"
        onClick={() => saveVideo(video)}
        disabled={busy}
        aria-label="保存视频"
      >
        <Download className="h-4 w-4" />保存
      </button>
      <button
        className="viewer-pill-btn"
        onClick={() => shareVideo(video)}
        aria-label="分享视频"
      >
        <Share2 className="h-4 w-4" />分享
      </button>
      <button
        className="viewer-pill-btn"
        style={confirmDelete === video.path
          ? { background: "rgba(255,69,58,0.85)", borderColor: "rgba(255,120,110,0.7)", color: "#fff" }
          : { color: "#ff9d97" }}
        onClick={() => removeVideo(video)}
        disabled={busy}
        aria-label="删除视频"
      >
        <Trash2 className="h-4 w-4" />{confirmDelete === video.path ? "确认删除" : "删除"}
      </button>
    </div>
  );

  return (
    <div className="viewer-shell fixed inset-0 z-50 flex flex-col" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="viewer-header flex shrink-0 items-center gap-2 px-3 py-3">
        {playing ? (
          <button className="viewer-pill-btn" style={{ minHeight: 38 }} onClick={() => { setPlaying(null); setPlayUrl(null); }} aria-label="返回视频列表">
            <ChevronLeft className="h-4 w-4" />列表
          </button>
        ) : (
          <span className="w-[68px]" />
        )}
        <span className="flex-1 truncate text-center text-[16px] font-semibold tracking-tight">{playing ? formatVideoTime(playing.createdAt) : "录制的视频"}</span>
        <button className="viewer-pill-btn" style={{ minHeight: 38 }} onClick={onClose} aria-label="关闭视频列表">
          <X className="h-4 w-4" />关闭
        </button>
      </div>

      {playing ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 px-4 py-4 overflow-y-auto">
          {playUrl ? (
            <video
              key={playUrl}
              src={playUrl}
              controls
              autoPlay
              playsInline
              loop
              className="max-h-[68dvh] w-auto max-w-full rounded-[28px] bg-black" style={{ boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14), 0 24px 60px rgba(2,6,14,0.6)" }}
            />
          ) : (
            <div className="text-[14px]" style={{ color: "var(--v-muted)" }}>正在打开视频…</div>
          )}
          <div className="text-[13px]" style={{ color: "var(--v-muted)" }}>
            {formatVideoTime(playing.createdAt)}{playing.size ? ` · ${formatVideoSize(playing.size)}` : ""}
          </div>
          {actionButtons(playing, true)}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
          <div className="mx-auto max-w-[640px] flex flex-col gap-2">
            {loading && <div className="py-10 text-center text-[14px]" style={{ color: "var(--v-muted)" }}>正在读取…</div>}
            {!loading && videos.length === 0 && (
              <div className="py-10 text-center text-[14px]" style={{ color: "var(--v-muted)" }}>还没有录过视频，点底部“录制”录一段。</div>
            )}
            {videos.map((video) => (
              <div key={video.path} className="flex flex-col gap-2.5 rounded-[22px] px-3.5 py-3.5" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid var(--v-line)" }}>
                <button className="flex items-center gap-3 text-left" onClick={() => openVideo(video)} aria-label="播放视频">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] text-white" style={{ background: "linear-gradient(160deg, rgba(124,199,255,0.35), rgba(64,110,180,0.18))", border: "1px solid rgba(255,255,255,0.16)" }}>
                    <Film className="h-5 w-5" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-[15px] font-medium">{formatVideoTime(video.createdAt)}</span>
                    <span className="block text-[13px]" style={{ color: "var(--v-muted)" }}>{formatVideoSize(video.size) || "预览视频"}</span>
                  </span>
                  <Play className="h-5 w-5 shrink-0" />
                </button>
                {actionButtons(video)}
              </div>
            ))}
          </div>
        </div>
      )}

      {status && <div className="shrink-0 truncate px-4 pb-3 text-center text-[13px]" style={{ color: "var(--v-muted)" }}>{status}</div>}
    </div>
  );
}
