// 查看器图库缩略图：导入时给每张壁纸画一张小图（thumb.jpg，约 240px 宽），
// 图库只显示这张小图，不再每张卡片都跑一整套图层 DOM + 全尺寸原图。
// 之前图库一打开就把所有壁纸的 project.json 和全尺寸图片全读进内存、
// 每张卡片一个 ProjectThumb（ResizeObserver + 整棵图层树），壁纸一多就卡死黑屏。
// 小图在导入时生成一次，之后图库打开就是几十张轻量图片，滑起来不卡。
import { loadLayerImages, drawLayer, flattenLayers } from "@/lib/viewer-record";
import type { AnyLayer } from "@/lib/ca/types";

export async function generateViewerThumb(
  doc: any,
  projectId: string,
  width = 240
): Promise<Blob> {
  const docW: number = doc?.meta?.width || 390;
  const docH: number = doc?.meta?.height || 844;
  const height = Math.max(1, Math.round((width * docH) / docW));
  const background: string = doc?.meta?.background || "#000000";
  const isGyro = !!doc?.meta?.gyroEnabled;
  const bgLayers: AnyLayer[] = doc?.docs?.background?.layers || [];
  const floatLayers: AnyLayer[] = isGyro
    ? doc?.docs?.wallpaper?.layers || []
    : doc?.docs?.floating?.layers || [];
  const allLayers = [...bgLayers, ...floatLayers];
  const images = await loadLayerImages(allLayers, projectId);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d 不可用");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  for (const layer of flattenLayers(bgLayers)) {
    drawLayer(ctx, layer, images, width, height, docW, docH, 0, 0);
  }
  for (const layer of flattenLayers(floatLayers)) {
    drawLayer(ctx, layer, images, width, height, docW, docH, 0, 0);
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82)
  );
  if (!blob) throw new Error("缩略图生成失败");
  return blob;
}
