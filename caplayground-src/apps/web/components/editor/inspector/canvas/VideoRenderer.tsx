import { useTimeline } from "@/context/TimelineContext";
import { VideoLayer } from "@/lib/ca/types";
import useStateTransition from "@/hooks/use-state-transition";
import { assetCache, useVideoFrames } from "@/hooks/use-asset-url";
import { useEditor } from "../../editor-context";

interface VideoRendererProps {
  layer: VideoLayer;
}

function SyncWithStateRenderer({
  video,
}: {
  video: VideoLayer;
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
    const frameAssetId = `${video.id}_frame_${frameIndex}`;
    const imageSrc = assetCache.get(frameAssetId);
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
    return <SyncWithStateRenderer video={video} />;
  }

  let localT = (currentTime / 1000) % duration;
  if (autoReverses) {
    const cycle = duration * 2;
    const m = (currentTime / 1000) % cycle;
    localT = m <= duration ? m : (cycle - m);
  }

  const frameIndex = Math.floor(localT * fps) % frameCount;
  const src = frames.get(frameIndex);
  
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
