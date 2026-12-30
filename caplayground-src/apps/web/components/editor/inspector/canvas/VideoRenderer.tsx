import { useTimeline } from "@/context/TimelineContext";
import { VideoLayer } from "@/lib/ca/types";
import useStateTransition from "@/hooks/use-state-transition";
import { useVideoFrames } from "@/hooks/use-asset-url";
import { useEditor } from "../../editor-context";

interface VideoRendererProps {
  layer: VideoLayer;
}

// 取某一帧的地址；那一帧没加载到（文件缺失/截帧范围外）就退到最近的一帧，
// 画布不能因为一帧缺失就白着。
function frameSrcAt(frames: Map<number, string>, frameIndex: number): string | undefined {
  const hit = frames.get(frameIndex);
  if (hit || frames.size === 0) return hit;
  let best = -1;
  for (const idx of frames.keys()) {
    if (best < 0 || Math.abs(idx - frameIndex) < Math.abs(best - frameIndex)) best = idx;
  }
  return best >= 0 ? frames.get(best) : undefined;
}

function SyncWithStateRenderer({
  video,
  frames,
}: {
  video: VideoLayer;
  frames: Map<number, string>;
}) {
  const { viewDoc, doc } = useEditor();
  const meta = (viewDoc ?? doc)?.meta;
  const isFullBleed = !!meta && Math.abs(video.size.w - meta.width) < 2 && Math.abs(video.size.h - meta.height) < 2;
  if (!video.children || video.children.length === 0) return null;
  
  const childrenWithAnimatedZ = video.children.map((child) => {
    const transition = useStateTransition(child);
    return {
      child,
      animatedZPosition: transition.zPosition ?? 0
    };
  });
  
  const topChildData = childrenWithAnimatedZ.sort((a, b) => (b.animatedZPosition ?? 0) - (a.animatedZPosition ?? 0))[0];
  
  const topChild = topChildData.child;
  
  if (!topChild) return null;
  
  if (topChild.type === 'image') {
    const frameIndex = video.children.findIndex((child) => child.id === topChild.id);
    // 帧图地址走 useVideoFrames 的 frames 表（加载完会触发重渲染），
    // 别再自己拼缓存键去 assetCache 里捞：键的拼法一改（带文件名防旧图），
    // 这边捞不到就整张画布白屏，检查器里却能看到图（2026-12-30 FWMN 实证）。
    const imageSrc = frameSrcAt(frames, frameIndex);
    if (!imageSrc) return null;
    
    return (
      <img
        src={imageSrc}
        alt={topChild.name}
        style={{
          width: "100%",
          height: "100%",
          objectFit: isFullBleed ? "cover" : "fill",
          maxWidth: "none",
          maxHeight: "none",
          borderRadius: video.cornerRadius,
        }}
        draggable={false}
      />
    );
  }
  
  return null;
}

export default function VideoRenderer({
  layer: video,
}: VideoRendererProps) {
  const { currentTime } = useTimeline();
  const { viewDoc, doc } = useEditor();
  const meta = (viewDoc ?? doc)?.meta;
  // 铺满画布的视频按比例裁切铺满（cover），不拉伸变形；小图层保持 fill。
  const isFullBleed = !!meta && Math.abs(video.size.w - meta.width) < 2 && Math.abs(video.size.h - meta.height) < 2;
  const frameCount = video.frameCount || 0;
  const fps = video.fps || 30;
  const duration = video.duration || (frameCount / fps);
  const autoReverses = video.autoReverses || false;

  const { frames, loading } = useVideoFrames({
    videoId: video.id,
    frameCount,
    framePrefix: video.framePrefix || "",
    frameExtension: video.frameExtension || "",
    frameFiles: video.frameFiles,
    skip: frameCount <= 1,
  });

  if (frameCount <= 1) return null;
  
  if (video.syncWWithState) {
    return <SyncWithStateRenderer video={video} frames={frames} />;
  }

  let localT = (currentTime / 1000) % duration;
  if (autoReverses) {
    const cycle = duration * 2;
    const m = (currentTime / 1000) % cycle;
    localT = m <= duration ? m : (cycle - m);
  }

  const frameIndex = Math.floor(localT * fps) % frameCount;
  const src = frameSrcAt(frames, frameIndex);
  
  if (loading || !src) return null;
  return (
    <img
      src={src}
      alt={video.name}
      style={{
        width: "100%",
        height: "100%",
        objectFit: isFullBleed ? "cover" : "fill",
        maxWidth: "none",
        maxHeight: "none",
        borderRadius: video.cornerRadius,
      }}
      draggable={false}
    />
  );
}
