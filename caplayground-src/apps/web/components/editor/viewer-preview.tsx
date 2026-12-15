"use client";

import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/components/editor/editor-context";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { CanvasPreview } from "@/components/editor/canvas-preview";
import { Play, Download, Clock, ArrowLeft, Share2, Film } from "lucide-react";
import { ViewerVideosPanel } from "@/components/editor/viewer-videos-panel";
import { saveBlobToLocal } from "@/lib/viewer-save";
import { getViewerSaveDir, DEFAULT_VIEWER_SAVE_DIR } from "@/app/viewer/page";
import { setViewerLiveUnlockProgress, setViewerLiveSleepProgress } from "@/lib/viewer-live-state";
import { CLOCK_STYLES } from "@/lib/clock-glass";

// 查看器只看模式的预览页：锁屏样子 + 大播放/暂停 + 可调时钟 + 保存预览视频。
// 锁屏（DevicePreview）由 CanvasPreview 的 defaultShowPreview 打开。
//
// 玩法（按真机锁屏来）：
// - 点播放：播一次“锁屏 → 上滑解锁 → 到桌面”的交互过程（壁纸跟着解锁换场景），
//   不是左右晃；锁屏上等 1 秒再滑，1 秒滑完，到桌面等着，过程长一点、明显一点。
// - 在锁屏上往上滑：解锁，锁屏界面滑走，露出主屏幕样子；再从顶部往下滑回来。
// - 点“录制预览视频”：点一下开始录，再点一下停止并保存，文件名和壁纸同名（xxx.mp4），
//   录的时候不自动解锁，用户自己在锁屏上往上滑解锁，手指滑多少录多少，
//   手动解锁的操作画面也录进去。
// - 点“调时钟”：调时钟上下位置、颜色、粗细、透明度、拉长拉短，改完就记住，录出来的视频也是这个样子。拉长拉短只拉竖向，原位置不动。
export function ViewerPreview({ projectName, onBack }: { projectName: string; onBack: () => void }) {
  const { doc } = useEditor();
  const [clockY, setClockY] = useLocalStorage<number>("caplay_viewer_clock_y", 0);
  // 时钟自定义（和手机锁屏一样）：颜色、粗细（形状）、透明度、拉长拉短，存在本地，下次打开还记得。
  const [clockColor, setClockColor] = useLocalStorage<string>("caplay_viewer_clock_color", "#ffffff");
  const [clockWeight, setClockWeight] = useLocalStorage<number>("caplay_viewer_clock_weight", 700);
  const [clockOpacity, setClockOpacity] = useLocalStorage<number>("caplay_viewer_clock_opacity", 1);
  const [clockStretch, setClockStretch] = useLocalStorage<number>("caplay_viewer_clock_stretch", 1);
  const [clockStyle, setClockStyle] = useLocalStorage<string>("caplay_viewer_clock_style", "rounded");
  const [clockMode, setClockMode] = useLocalStorage<string>("caplay_viewer_clock_mode", "glass");
  const clockSnapshotRef = useRef<any>(null);
  const openClockPanel = () => {
    clockSnapshotRef.current = { clockY, clockColor, clockWeight, clockOpacity, clockStretch, clockStyle, clockMode };
    setShowClockPanel(true);
  };
  const cancelClockPanel = () => {
    const s = clockSnapshotRef.current;
    if (s) { setClockY(s.clockY); setClockColor(s.clockColor); setClockWeight(s.clockWeight); setClockOpacity(s.clockOpacity); setClockStretch(s.clockStretch); setClockStyle(s.clockStyle); setClockMode(s.clockMode); }
    setShowClockPanel(false);
  };
  const [showClockPanel, setShowClockPanel] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordStatus, setRecordStatus] = useState("");
  // 锁屏是不是已上滑解锁（DevicePreview 回报），录视频时决定画不画时钟。
  const [unlocked, setUnlocked] = useState(false);
  // 锁屏现在的状态（DevicePreview 回报）：Sleep / Locked / Unlock，录视频时决定从息屏、锁屏还是解锁开始录。
  const [phoneState, setPhoneState] = useState("Locked");
  // 点“保存预览视频”自动上滑解锁：值每次 +1 就让锁屏自动滑上去一次。
  const [autoUnlockSignal, setAutoUnlockSignal] = useState(0);
  // 点“播放”重播：值每次 +1 就回到锁屏一次。
  const [autoLockSignal, setAutoLockSignal] = useState(0);
  const [autoSleepSignal, setAutoSleepSignal] = useState(0);
  const [autoWakeSignal, setAutoWakeSignal] = useState(0);
  const recordTimersRef = useRef<number[]>([]);
  // 点预览里的时钟打开调整面板（照系统锁屏自定义）；面板开合通知时钟出/收拖拽把手。
  useEffect(() => {
    const open = () => openClockPanel();
    window.addEventListener("caplay-open-clock-panel", open);
    return () => window.removeEventListener("caplay-open-clock-panel", open);
  }, []);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("caplay-clock-panel-state", { detail: { open: showClockPanel } }));
  }, [showClockPanel]);
  // 录制视频管理面板：点底部“视频”打开列表；录完自动打开并播放刚录的那份。
  const [showVideos, setShowVideos] = useState(false);
  const [initialVideoPath, setInitialVideoPath] = useState<string | null>(null);

  const wallpaperName = projectName || doc?.meta.name || "wallpaper";

  // 播放 = 播一次“锁屏 → 上滑解锁 → 到桌面”的交互过程，不是左右晃。
  // 锁屏上等 1 秒再上滑解锁，1 秒滑完，到桌面等着，过程长一点、明显一点；
  // 已解锁时点一下先回到锁屏，0.4 秒后再等 1 秒上滑解锁，等于重播一次。
  const togglePlay = () => {
    if (unlocked) {
      setAutoLockSignal((n) => n + 1);
      setTimeout(() => setAutoUnlockSignal((n) => n + 1), 1400);
    } else {
      setTimeout(() => setAutoUnlockSignal((n) => n + 1), 1000);
    }
  };

  // 保存预览视频：点一下开始录，再点一下停止并保存。录出来的视频就是“锁屏 → 上滑 → 解锁”的完整过程，
  // 不用先手滑解锁再点录；屏幕上也同步滑上去，看到的就是录到的。
  // 录的时候不自动解锁：用户自己在锁屏上往上滑解锁，手指滑多少录多少，
  // 手动解锁的操作画面也录进去。
  // 文件名和壁纸同名（xxx.mp4），以后传目录时一眼就能对上。
  // 清晰优先：1080 宽、H.264、约 5Mbps、30fps（60fps 在 WKWebView 里容易掉帧，不上）。
  const recordStopRef = useRef(false);
  const startRecording = async () => {
    if (recording) return;
    setRecording(true);
    setShowClockPanel(false);
    setRecordStatus("正在录预览视频…先息屏再点亮，然后在锁屏上往上滑解锁，再点一下停止保存");
    recordStopRef.current = false;
    // 开始录之前先把实时解锁进度拨回屏幕现在的状态：上次解锁完没清掉的旧进度
    // （锁屏上看着是锁屏，录屏那边还记着已解锁）会让整段视频从解锁那套开始画，锁屏全丢。
    setViewerLiveUnlockProgress(unlocked ? 1 : 0, unlocked);
    // 息屏进度也拨回屏幕现在的状态：要是正在息屏（屏幕暗着）就点开始录，
    // 录屏那边得知道现在是息屏，不然一开头就画成亮屏锁屏，息屏那段全丢。
    setViewerLiveSleepProgress(phoneState === "Sleep" ? 1 : 0, phoneState === "Sleep");
    // 每一步都有：录制开始自动息屏黑约 0.8 秒再点亮到锁屏（屏幕同步黑→亮），
    // 然后用户上滑解锁跟手录到桌面。已解锁先回锁屏再息屏。
    if (unlocked) {
      setAutoLockSignal((n) => n + 1);
      setViewerLiveUnlockProgress(0, false);
    }
    recordTimersRef.current.forEach((id) => window.clearTimeout(id));
    recordTimersRef.current = [
      window.setTimeout(() => {
        if (phoneState !== "Sleep") setAutoSleepSignal((n) => n + 1);
        setRecordStatus("息屏中…马上点亮到锁屏");
      }, unlocked ? 450 : 250),
      window.setTimeout(() => {
        setAutoWakeSignal((n) => n + 1);
        setRecordStatus("已点亮锁屏…往上滑解锁到桌面，再点一下停止保存");
      }, (unlocked ? 450 : 250) + 1400),
    ];
    try {
      const { recordWallpaperPreview } = await import("@/lib/viewer-record");
      const blob = await recordWallpaperPreview({
        doc: doc as any,
        width: 1080,
        videoBitsPerSecond: 5_000_000,
        unlocked,
        autoUnlock: false,
        live: true,
        stopRef: recordStopRef,
      });
      const filename = `${wallpaperName}.mp4`;
      const saveDir = getViewerSaveDir();
      // 先走原生导出桥（App 里直接存到“文件”→壁纸查看器→保存目录）；桥不在就走浏览器下载。
      const result = await saveBlobToLocal(blob, filename, saveDir);
      if (result.ok) {
        setRecordStatus(result.savedPath ? `已保存：${result.savedPath}` : `已保存：${filename}`);
      } else {
        setRecordStatus(result.message || "保存失败，请重试。");
      }
      // 存进项目 recordings/（带时间戳不覆盖旧的），同时更新 preview.mp4 供分享壁纸用；
      // 存好就自动打开视频面板播放刚录的这份，马上能看效果、保存、删除、分享。
      try {
        const { addRecording } = await import("@/lib/viewer-videos");
        const projectId = (doc as any)?.meta?.id;
        if (projectId) {
          const path = await addRecording(projectId, blob);
          setInitialVideoPath(path);
          setShowVideos(true);
        }
      } catch { /* 视频存不进项目不影响已保存到“文件”的那份 */ }
    } catch (err) {
      console.error("record preview failed", err);
      setRecordStatus("录制失败，请重试。");
    } finally {
      recordTimersRef.current.forEach((id) => window.clearTimeout(id));
      recordTimersRef.current = [];
      setRecording(false);
    }
  };

  // 录制按钮：没录就点一下开始，正在录就点一下停止保存。
  const toggleRecording = () => {
    if (recording) {
      recordStopRef.current = true;
      setRecordStatus("正在保存…");
    } else {
      startRecording();
    }
  };

  // 分享到壁纸匣：把原包（original.tendies）和录好的预览视频（preview.mp4）
  // 一起发给原生分享桥，原生那边弹出系统分享单，选壁纸匣就自动跳过去填进上传界面。
  // 只发项目号和文件名，原生直接从 App 沙盒里读文件，不用走 base64 分块。
  const [sharing, setSharing] = useState(false);
  const shareWallpaper = async () => {
    const projectId = (doc as any)?.meta?.id;
    if (!projectId) {
      setRecordStatus("分享失败：找不到这个壁纸的项目。");
      return;
    }
    const handler = (window as any)?.webkit?.messageHandlers?.tendiesShare;
    if (!handler) {
      setRecordStatus("分享失败：请在壁纸查看器 App 里打开再分享。");
      return;
    }
    setSharing(true);
    setRecordStatus("正在准备分享…");
    try {
      // 先确认原包在不在（老项目可能没存 original.tendies）。
      const { nsLoadBytesIfExists } = await import("@/lib/native-storage");
      const tendiesBytes = await nsLoadBytesIfExists(projectId, "original.tendies");
      if (!tendiesBytes) {
        setRecordStatus("分享失败：这个壁纸是旧版导入的，没有原包，重新导入一次再分享。");
        setSharing(false);
        return;
      }
      const videoBytes = await nsLoadBytesIfExists(projectId, "preview.mp4");
      handler.postMessage({
        type: "share",
        projectId,
        tendiesFile: "original.tendies",
        videoFile: videoBytes ? "preview.mp4" : null,
        name: wallpaperName,
      });
      setRecordStatus(videoBytes ? "已弹出分享单，选壁纸匣就能跳过去。" : "已弹出分享单（这次没录预览视频，只发壁纸），选壁纸匣就能跳过去。");
    } catch (err) {
      console.error("share failed", err);
      setRecordStatus("分享失败，请重试。");
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      className="relative flex flex-col bg-background"
      style={{
        height: `calc(100dvh - var(--unofficial-banner-height, 0px))`,
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      {/* 顶栏只剩壁纸名，返回键挪到左下角（顶上贴着状态栏，按钮放那儿难按又挡字）。 */}
      <div className="flex items-center justify-center px-3 py-3 border-b shrink-0">
        <span className="font-medium text-base truncate">{wallpaperName}</span>
      </div>
      <div className="flex-1 min-h-0 px-4 py-5 overflow-hidden">
        <CanvasPreview defaultShowPreview hideChrome screenSwipeUnlock onPhoneStateChange={(s) => { setUnlocked(s === "Unlock"); setPhoneState(s); }} autoUnlockSignal={autoUnlockSignal} autoLockSignal={autoLockSignal} autoSleepSignal={autoSleepSignal} autoWakeSignal={autoWakeSignal} />
      </div>
      {/* 底部 Dock 栏：跟苹果 Dock 一样，圆角浮条，五个按钮一排，带弹跳动画。
          返回、播放、时钟、录制、分享。 */}
      <div className="shrink-0 px-4 pb-2 pt-1">
        <div
          className="mx-auto max-w-[520px] rounded-[28px] border bg-background/80 backdrop-blur-xl shadow-lg px-3 py-3 flex items-center justify-center gap-2"
          style={{ animation: "dock-pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both" }}
        >
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={onBack}
            aria-label="返回查看器"
          >
            <ArrowLeft className="h-4 w-4" />
            返回
          </button>
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={togglePlay}
            aria-label="播放解锁到桌面"
          >
            <Play className="h-4 w-4" />
            播放
          </button>
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={() => (showClockPanel ? setShowClockPanel(false) : openClockPanel())}
            aria-label="调时钟"
          >
            <Clock className="h-4 w-4" />
            时钟
          </button>
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={toggleRecording}
            aria-label="录制预览视频"
          >
            <Download className="h-4 w-4" />
            {recording ? "停止" : "录制"}
          </button>
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={() => { setInitialVideoPath(null); setShowVideos(true); }}
            aria-label="录制的视频"
          >
            <Film className="h-4 w-4" />
            视频
          </button>
          <button
            className="caplay-pill px-1 py-2 text-xs border flex flex-col items-center justify-center gap-0.5 min-h-[52px] flex-1 transition-transform duration-200 active:scale-90"
            style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
            onClick={shareWallpaper}
            disabled={sharing}
            aria-label="分享到壁纸匣"
          >
            <Share2 className="h-4 w-4" />
            分享
          </button>
        </div>
        {recordStatus && <div className="text-sm text-muted-foreground text-center truncate mt-2">{recordStatus}</div>}
        <style>{`@keyframes dock-pop { 0% { transform: scale(0.85) translateY(16px); opacity: 0; } 60% { transform: scale(1.04) translateY(0); opacity: 1; } 100% { transform: scale(1) translateY(0); opacity: 1; } }`}</style>
        {showClockPanel && (
          <div data-clock-panel className="absolute left-3 right-3 bottom-28 z-50 mx-auto max-w-[520px] rounded-[36px] px-5 py-3 flex flex-col gap-2.5 max-h-[58dvh] overflow-y-auto text-white"
            style={{ background: "linear-gradient(180deg, rgba(70,70,80,0.55), rgba(28,28,34,0.62))", backdropFilter: "blur(28px) saturate(1.6)", WebkitBackdropFilter: "blur(28px) saturate(1.6)", boxShadow: "inset 0 1px 1px rgba(255,255,255,0.5), inset 0 0 0 0.5px rgba(255,255,255,0.25), 0 18px 50px rgba(0,0,0,0.45)" }}>
            <div className="flex items-center justify-between">
              <button className="rounded-full px-4 py-1.5 text-sm" style={{ background: "rgba(255,255,255,0.16)", boxShadow: "inset 0 1px 1px rgba(255,255,255,0.4)" }} onClick={cancelClockPanel}>取消</button>
              <span className="font-medium">字体与颜色</span>
              <button className="rounded-full px-4 py-1.5 text-sm font-medium" style={{ background: "rgba(255,255,255,0.92)", color: "#111" }} onClick={() => setShowClockPanel(false)}>完成</button>
            </div>
            <div className="flex gap-4 overflow-x-auto pb-1 px-1">
              {CLOCK_STYLES.map((s) => (
                <button key={s.id} data-clock-style={s.id} className="shrink-0 rounded-2xl px-3 py-2"
                  style={(clockStyle || "rounded") === s.id ? { outline: "2px solid rgba(255,255,255,0.85)", outlineOffset: 2, background: "rgba(255,255,255,0.10)" } : undefined}
                  onClick={() => setClockStyle(s.id)} aria-label={`时钟样式 ${s.name}`}>
                  <span style={{ fontFamily: s.fontFamily, fontWeight: s.sampleWeight, fontSize: 32, lineHeight: "36px" }}>12</span>
                </button>
              ))}
            </div>
            <input type="range" min={300} max={900} step={100} value={clockWeight || 700} aria-label="时钟粗细"
              onChange={(e) => setClockWeight(Number(e.target.value))} className="w-full h-8" style={{ accentColor: "#ffffff" }} />
            <div className="h-px" style={{ background: "rgba(255,255,255,0.18)" }} />
            <div className="flex items-center gap-4 overflow-x-auto px-1 py-1">
              <button className="h-9 w-9 rounded-full shrink-0" aria-label="时钟颜色 渐变"
                style={{ background: "conic-gradient(#7ee8c7,#64d2ff,#bf5af2,#ff9a3d,#7ee8c7)", outline: "2px solid #fff", outlineOffset: 2 }}
                onClick={() => setClockColor("#ffffff")} />
              {["#ffffff", "#64d2ff", "#a8c8ff", "#d8b4fe", "#f0abfc", "#ff9a3d", "#ffd60a", "#34c759", "#ff3b30", "#000000"].map((c) => (
                <button key={c} className="h-9 w-9 rounded-full shrink-0" aria-label={`时钟颜色 ${c}`}
                  style={{ backgroundColor: c, outline: (clockColor || "#ffffff") === c ? "2.5px solid #fff" : "none", outlineOffset: 2 }}
                  onClick={() => setClockColor(c)} />
              ))}
              <input type="color" value={clockColor || "#ffffff"} onChange={(e) => setClockColor(e.target.value)}
                className="h-9 w-9 shrink-0 cursor-pointer bg-transparent border-0 p-0" aria-label="自定义时钟颜色" />
            </div>
            <input type="range" min={30} max={100} step={1} value={Math.round((clockOpacity ?? 1) * 100)} aria-label="时钟透明度"
              onChange={(e) => setClockOpacity(Number(e.target.value) / 100)} className="w-full h-8" style={{ accentColor: "#ffffff" }} />
            <div className="flex items-center gap-3 text-sm">
              <span className="w-14 shrink-0 opacity-80">高度</span>
              <input type="range" min={70} max={320} step={1} value={Math.round((clockStretch ?? 1) * 100)} aria-label="时钟高度"
                onChange={(e) => setClockStretch(Number(e.target.value) / 100)} className="flex-1 h-8" style={{ accentColor: "#ffffff" }} />
              <span className="w-12 text-right">{Math.round((clockStretch ?? 1) * 100)}%</span>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <span className="w-14 shrink-0 opacity-80">上下</span>
              <input type="range" min={-200} max={200} step={5} value={clockY || 0} aria-label="时钟上下"
                onChange={(e) => setClockY(Number(e.target.value))} className="flex-1 h-8" style={{ accentColor: "#ffffff" }} />
              <span className="w-12 text-right">{clockY || 0}px</span>
            </div>
            <div className="flex justify-center gap-10 pt-1">
              {(["glass", "solid"] as const).map((m) => (
                <button key={m} data-clock-mode={m} className="rounded-full px-8 py-2.5 text-sm"
                  style={(clockMode || "glass") === m ? { background: "rgba(255,255,255,0.28)", boxShadow: "inset 0 1px 1px rgba(255,255,255,0.5)" } : { opacity: 0.65 }}
                  onClick={() => setClockMode(m)}>
                  {m === "glass" ? "玻璃" : "实线"}
                </button>
              ))}
            </div>
            <p className="text-xs opacity-70 text-center">拖时钟右下角把手拉长高度，只变高、宽度不变。录出来的视频也是这个样子。</p>
          </div>
        )}
      </div>
      {showVideos && (doc as any)?.meta?.id && (
        <ViewerVideosPanel
          projectId={(doc as any).meta.id}
          wallpaperName={wallpaperName}
          initialPath={initialVideoPath}
          onClose={() => setShowVideos(false)}
        />
      )}
    </div>
  );
}
