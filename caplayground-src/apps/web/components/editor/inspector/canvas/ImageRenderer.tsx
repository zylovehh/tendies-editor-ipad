import { useState } from "react";
import { ImageLayer } from "@/lib/ca/types";
import { useAssetUrl } from "@/hooks/use-asset-url";
import { useEditor } from "../../editor-context";

interface ImageRendererProps {
  layer: ImageLayer;
  ca?: 'background' | 'floating' | 'wallpaper';
}

export default function ImageRenderer({
  layer,
  ca,
}: ImageRendererProps) {
  const [nativeAttempt, setNativeAttempt] = useState(0);
  const [retry, setRetry] = useState(0);
  const { src, loading } = useAssetUrl({
    cacheKey: layer.id + `-native${nativeAttempt}-r${retry}`,
    assetSrc: layer.src,
    nativeAttempt,
    ca,
  });
  // 铺满画布的背景图：按比例裁切铺满（cover），不拉伸；别的图层保持原来的 fill。
  // 切到横屏时竖图要是不裁，图层铺满了、图却还是竖条，看着还是错的。
  const { viewDoc, doc } = useEditor();
  const meta = (viewDoc ?? doc)?.meta;
  const isFullBleed = !!meta &&
    Math.abs(layer.size.w - meta.width) < 2 &&
    Math.abs(layer.size.h - meta.height) < 2;

  if (loading || !src) return null;
  return (
    <img
      src={src}
      alt={layer.name}
      decoding="async"
      loading="lazy"
      onError={() => {
        if (!src.includes("://app/local/")) return; // 本地图地址协议跟随当前 origin（换 origin 后协议名会变），只认 //app/local/ 这段
        // 先同路径重试（写盘可能还没落盘），3 次后再换下一个本地路径
        if (retry < 3) { setTimeout(() => setRetry((r) => r + 1), 500); }
        else if (nativeAttempt < 2) { setNativeAttempt((a) => a + 1); setRetry(0); }
      }}
      style={{
        width: "100%",
        height: "100%",
        left: 0,
        top: 0,
        transform: 'none',
        objectFit: isFullBleed ? "cover" : "fill",
        maxWidth: "none",
        maxHeight: "none",
        borderRadius: layer.cornerRadius,
      }}
      draggable={false}
    />
  );
}
