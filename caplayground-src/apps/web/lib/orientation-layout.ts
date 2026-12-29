// 横竖屏同时编辑：一个工程横竖两画布，图层共享一套，
// 位置大小各方向各记（layer.orientationLayout），切换套对应摆放；
// 改内容两边同步，改摆放只当前方向。
export type Orientation = "portrait" | "landscape";
export type LayerGeometry = {
  position: { x: number; y: number };
  size: { w: number; h: number };
  rotation?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
};

export function orientationOf(width: number, height: number): Orientation {
  return width > height ? "landscape" : "portrait";
}

function geometryOf(l: any): LayerGeometry {
  return {
    position: { x: l.position?.x ?? 0, y: l.position?.y ?? 0 },
    size: { w: l.size?.w ?? 0, h: l.size?.h ?? 0 },
    rotation: l.rotation,
    scale: l.scale,
    scaleX: l.scaleX,
    scaleY: l.scaleY,
  };
}

// 把当前摆放记进当前方向（递归所有图层）。
export function captureOrientationLayout(layers: any[], dir: Orientation): any[] {
  return (layers || []).map((l: any) => ({
    ...l,
    orientationLayout: { ...(l.orientationLayout || {}), [dir]: geometryOf(l) },
    ...(Array.isArray(l.children) ? { children: captureOrientationLayout(l.children, dir) } : {}),
  }));
}

// 套目标方向摆放：记过的直接套；没记过的按中心等比挪（首次切换自动摆），
// 铺满旧画布的图层铺满新画布。
export function applyOrientationLayout(
  layers: any[], dir: Orientation,
  fromW: number, fromH: number, toW: number, toH: number, deep = false,
): any[] {
  const s = Math.min(toW / fromW, toH / fromH);
  return (layers || []).map((l: any) => {
    if (l.id === "background" || l.id === "floating") {
      return {
        ...l,
        position: { x: toW / 2, y: toH / 2 },
        size: { w: toW, h: toH },
        orientationLayout: {
          ...(l.orientationLayout || {}),
          [dir]: { position: { x: toW / 2, y: toH / 2 }, size: { w: toW, h: toH } },
        },
        ...(Array.isArray(l.children)
          ? { children: applyOrientationLayout(l.children, dir, fromW, fromH, toW, toH, false) }
          : {}),
      };
    }
    const saved: LayerGeometry | undefined = l.orientationLayout?.[dir];
    let next: any;
    if (saved) {
      next = { ...l, position: { ...saved.position }, size: { ...saved.size },
        rotation: saved.rotation, scale: saved.scale, scaleX: saved.scaleX, scaleY: saved.scaleY };
    } else if ((l.size?.w ?? 0) >= fromW * 0.99 && (l.size?.h ?? 0) >= fromH * 0.99) {
      next = { ...l, position: { x: toW / 2, y: toH / 2 }, size: { w: toW, h: toH } };
    } else if (deep) {
      next = { ...l,
        position: { x: (l.position?.x ?? 0) * s, y: (l.position?.y ?? 0) * s },
        size: { w: (l.size?.w ?? 0) * s, h: (l.size?.h ?? 0) * s } };
    } else {
      next = { ...l,
        position: { x: toW / 2 + ((l.position?.x ?? 0) - fromW / 2) * s,
                    y: toH / 2 + ((l.position?.y ?? 0) - fromH / 2) * s },
        size: { w: (l.size?.w ?? 0) * s, h: (l.size?.h ?? 0) * s } };
    }
    if (Array.isArray(l.children)) {
      next.children = applyOrientationLayout(l.children, dir, fromW, fromH, toW, toH, true);
    }
    // 套完把这套摆放记下来，下次切回来还是这样。
    next.orientationLayout = { ...(l.orientationLayout || {}), [dir]: geometryOf(next) };
    return next;
  });
}

// 整份文档切方向：先记当前，再套目标，宽高对调。
export function switchDocOrientation(doc: any, target: Orientation): any {
  const fromW = doc.meta?.width || 390;
  const fromH = doc.meta?.height || 844;
  const current = orientationOf(fromW, fromH);
  if (current === target && doc.meta?.dualOrientation) return doc;
  const toW = target === "landscape" ? Math.max(fromW, fromH) : Math.min(fromW, fromH);
  const toH = target === "landscape" ? Math.min(fromW, fromH) : Math.max(fromW, fromH);
  const convert = (d: any) => d ? {
    ...d,
    layers: applyOrientationLayout(
      captureOrientationLayout(d.layers || [], current),
      target, fromW, fromH, toW, toH),
  } : d;
  return {
    ...doc,
    meta: { ...doc.meta, width: toW, height: toH, dualOrientation: true, activeOrientation: target },
    docs: {
      background: convert(doc.docs.background),
      floating: convert(doc.docs.floating),
      wallpaper: convert(doc.docs.wallpaper),
    },
  };
}

// 导出某套尺寸前：目标方向和当前方向不一样、且记过那套摆放时，
// 先切到那套摆放再缩放，避免导出横屏还是竖屏摆放等比缩。
export function docForOrientation(doc: any, target: Orientation): any {
  const w = doc.meta?.width || 390;
  const h = doc.meta?.height || 844;
  if (orientationOf(w, h) === target) return doc;
  const has = (layers: any[]): boolean => (layers || []).some(
    (l: any) => l.orientationLayout?.[target] || (Array.isArray(l.children) && has(l.children)));
  if (!has(doc.docs.background?.layers) && !has(doc.docs.floating?.layers) && !has(doc.docs.wallpaper?.layers)) {
    return doc;
  }
  return switchDocOrientation(doc, target);
}
