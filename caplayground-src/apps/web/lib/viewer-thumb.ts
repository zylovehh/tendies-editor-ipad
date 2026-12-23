// 查看器图库缩略图：导入时给每张壁纸画一张小图（thumb.jpg，约 240px 宽），
// 图库只显示这张小图，不再每张卡片都跑一整套图层 DOM + 全尺寸原图。
// 之前图库一打开就把所有壁纸的 project.json 和全尺寸图片全读进内存、
// 每张卡片一个整棵图层树，壁纸一多就卡死黑屏。
// 小图在导入时生成一次，之后图库打开就是几十张轻量图片，滑起来不卡。
//
// 2026-12-21 修黑/白缩略图：旧画法把图层树拍扁了逐层画（flattenLayers），
// 子图层丢了父图层的位移/缩放，坐标全错位——嵌套深的包（比如整棵场景
// 挂在一个 6050×4070 的大容器下）图全画到画布外，只剩底色：
// 底色深就是黑卡，底色是导入时填的浅灰就是白卡。
// 新画法按图层树递归画，父子变换一层层叠；再套上锁屏状态（Locked）
// 的覆盖值，并把关键帧动画算到锁屏附近那一帧，画出来的就是锁屏样子。
import { loadLayerImages, applyLayerAnimations } from "@/lib/viewer-record";
import { applyOverrides } from "@/components/editor/canvas-preview/utils/layerApplication";
import type { AnyLayer } from "@/lib/ca/types";

type LoadedImage = { img: HTMLImageElement; w: number; h: number };

// 递归画一层：坐标系是 CA 的 Y-up（原点左下），画布进来时已翻好。
// 每层先平移到自己的 position、转、缩放，再退回 anchorPoint，
// 之后本地坐标就是 0..w / 0..h，子图层的 position 也在这个坐标系里。
function drawNode(
  ctx: CanvasRenderingContext2D,
  layer: AnyLayer,
  images: Map<string, LoadedImage>,
  parentAlpha: number
) {
  const l = layer as any;
  if (l.visible === false || l.hidden) return;
  const w = l.size?.w ?? 0;
  const h = l.size?.h ?? 0;
  const alpha = parentAlpha * (typeof l.opacity === "number" ? l.opacity : 1);
  if (alpha <= 0.003) return;
  const anchorX = l.anchorPoint?.x ?? 0.5;
  const anchorY = l.anchorPoint?.y ?? 0.5;
  const scale = typeof l.scale === "number" && l.scale > 0 ? l.scale : 1;

  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.translate(l.position?.x ?? 0, l.position?.y ?? 0);
  if (l.rotation) ctx.rotate((l.rotation * Math.PI) / 180);
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.translate(-anchorX * w, -anchorY * h);
  if (l.masksToBounds && w > 0 && h > 0) {
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
  }
  if (w > 0 && h > 0) {
    if (l.backgroundColor && layer.type !== "shape") {
      ctx.fillStyle = l.backgroundColor;
      ctx.fillRect(0, 0, w, h);
    }
    if (layer.type === "image") {
      const name = (l.src || "").split("/").pop() || "";
      const entry = images.get(name);
      if (entry) {
        // 图片本身是 Y-down，翻一下再画，不然上下颠倒。
        ctx.save();
        ctx.translate(0, h);
        ctx.scale(1, -1);
        ctx.drawImage(entry.img, 0, 0, w, h);
        ctx.restore();
      }
    } else if (layer.type === "shape" && (l.fill || l.backgroundColor)) {
      ctx.fillStyle = l.fill || l.backgroundColor;
      if (l.shape === "circle" || l.shape === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(0, 0, w, h);
      }
    }
  }
  const children: AnyLayer[] = Array.isArray(l.children) ? l.children : [];
  // zPosition 小的先画（在下面）。
  const ordered = [...children].sort(
    (a: any, b: any) => (a.zPosition ?? 0) - (b.zPosition ?? 0)
  );
  for (const child of ordered) drawNode(ctx, child, images, alpha);
  ctx.restore();
}

// 把 scrub 时间轴（speed=0 + timeOffset 定格的那种）解开：
// 缩略图要的是锁屏那一帧，不是息屏定格的第 0 帧。
// 解开后按 t=0.86 秒算动画（锁屏切换动画的常见时长），
// 透明度/位置这类关键帧就落在锁屏附近，不会整层透明。
function unlockScrub(layers: AnyLayer[]): AnyLayer[] {
  return layers.map((layer) => {
    const l = layer as any;
    const next: any = { ...l };
    if (l.speed === 0 && l.timeOffset !== undefined) {
      delete next.timeOffset;
      delete next.speed;
    }
    if (Array.isArray(l.children) && l.children.length) {
      next.children = unlockScrub(l.children);
    }
    return next as AnyLayer;
  });
}

export async function generateViewerThumb(
  doc: any,
  projectId: string,
  width = 240
): Promise<Blob> {
  const docW: number = doc?.meta?.width || 390;
  const docH: number = doc?.meta?.height || 844;
  const height = Math.max(1, Math.round((width * docH) / docW));
  // 底色兜底用深色，不再用浅灰——图层画不全时至少不出一张白卡。
  const rawBg: string = doc?.meta?.background || "#0b0e14";
  const background = rawBg === "#e5e7eb" ? "#0b0e14" : rawBg;
  const isGyro = !!doc?.meta?.gyroEnabled;
  const bgDoc = doc?.docs?.background;
  const floatDoc = isGyro ? doc?.docs?.wallpaper : doc?.docs?.floating;
  const prepare = (d: any): AnyLayer[] => {
    const layers: AnyLayer[] = d?.layers || [];
    if (!layers.length) return layers;
    const locked = applyOverrides(layers, d?.stateOverrides, "Locked");
    return applyLayerAnimations(unlockScrub(locked), 0.86);
  };
  const bgLayers = prepare(bgDoc);
  const floatLayers = prepare(floatDoc);
  const images = await loadLayerImages([...bgLayers, ...floatLayers], projectId);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d 不可用");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  // 切到文档坐标（Y-up）：之后每层都按 CA 坐标画。
  const s = width / docW;
  ctx.translate(0, height);
  ctx.scale(s, -s);
  // 文档高宽比和画布一致时不用裁；不一致就按画布裁掉多余部分。
  ctx.beginPath();
  ctx.rect(0, 0, docW, docH);
  ctx.clip();
  for (const layer of bgLayers) drawNode(ctx, layer, images, 1);
  for (const layer of floatLayers) drawNode(ctx, layer, images, 1);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82)
  );
  if (!blob) throw new Error("缩略图生成失败");
  return blob;
}
