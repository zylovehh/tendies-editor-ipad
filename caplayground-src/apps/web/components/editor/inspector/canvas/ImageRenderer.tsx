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

  // contentsGravity 摆法照真机画：resizeAspectFill 按比例裁切铺满框
  // （cover）、resizeAspect 按比例完整放进框（contain）、resize 拉伸
  // 填满框（fill），贴边/居中类不缩放按位置摆。以前不读它，导入的
  // 背景图一律 fill/cover 猜，框和图比例对不上就拉伸或露边。
  // 没写 contentsGravity 走老行为：铺满画布 cover、其余 fill。
  const gravity = (layer as any).contentsGravity as string | undefined;
  const gravityFit: Record<string, { fit: string; pos: string }> = {
    resizeAspectFill: { fit: "cover", pos: "center" },
    resizeAspect: { fit: "contain", pos: "center" },
    resize: { fit: "fill", pos: "center" },
    center: { fit: "none", pos: "center" },
    top: { fit: "none", pos: "center top" },
    bottom: { fit: "none", pos: "center bottom" },
    left: { fit: "none", pos: "left center" },
    right: { fit: "none", pos: "right center" },
    topLeft: { fit: "none", pos: "left top" },
    topRight: { fit: "none", pos: "right top" },
    bottomLeft: { fit: "none", pos: "left bottom" },
    bottomRight: { fit: "none", pos: "right bottom" },
  };
  const rect = (layer as any).contentsRect as { x: number; y: number; w: number; h: number } | undefined;
  const hasRect = !!rect && rect.w > 0 && rect.h > 0 && (rect.w < 0.999 || rect.h < 0.999);
  const mapped = gravity ? gravityFit[gravity] : undefined;
  // 有 contentsRect 时裁切区就是要铺满框的那块，按 fill 把裁切区对齐框；
  // 再叠 cover 会二次裁切、位置跑偏。
  const objectFit = hasRect ? "fill" : (mapped?.fit ?? (isFullBleed ? "cover" : "fill"));
  const objectPosition = mapped?.pos ?? "center";

  if (loading || !src) return null;
  const img = (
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
      style={hasRect && rect ? {
        // 整图放大到裁切区正好对齐图层框，框外部分由外层裁掉。
        // contentsRect 的 y 原点在左下（未翻转时），换到 CSS 顶部要翻一下；
        // 对称裁切（铺满导出写的那种）翻不翻一样。
        position: "absolute",
        width: `${100 / rect.w}%`,
        height: `${100 / rect.h}%`,
        left: `${(-rect.x / rect.w) * 100}%`,
        top: `${(-((layer as any).geometryFlipped === 1 ? rect.y : 1 - rect.y - rect.h) / rect.h) * 100}%`,
        transform: 'none',
        objectFit: objectFit as any,
        objectPosition,
        maxWidth: "none",
        maxHeight: "none",
      } : {
        width: "100%",
        height: "100%",
        left: 0,
        top: 0,
        transform: 'none',
        objectFit: objectFit as any,
        objectPosition,
        maxWidth: "none",
        maxHeight: "none",
        borderRadius: layer.cornerRadius,
      }}
      draggable={false}
    />
  );
  if (!hasRect) return img;
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", borderRadius: layer.cornerRadius }}>
      {img}
    </div>
  );
}
