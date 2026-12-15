import { AnyLayer, TextLayer } from "@/lib/ca/types";
import { findById } from "@/lib/editor/layer-utils";

export const applyOverrides = (
  layers: AnyLayer[],
  overrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
  state: string | undefined
): AnyLayer[] => {
  if (!overrides || !state || state === 'Base State') return layers;
  const rootCopy = structuredClone(layers);
  let list = overrides[state] || [];
  if ((!list || list.length === 0) && /\s(Light|Dark)$/.test(String(state))) {
    const base = String(state).replace(/\s(Light|Dark)$/, '');
    list = overrides[base] || [];
  }
  // 预览和导出对齐（哥哥 2026-12-12 定）：导出时会把只在一个态设过的值
  // 沿用到缺的态，预览也照同一规则补，不然预览正常、真机不一样
  //（放大只设锁屏时，预览桌面正常、真机人物消失就是这么来的）。
  const have = new Set(list.map((o) => `${o.targetId}|${o.keyPath}`));
  const filled = [...list];
  for (const [st, ovs] of Object.entries(overrides)) {
    if (st === state) continue;
    // 解锁态的值不往锁屏/休眠填：只在解锁设了石洞放大+透明时，
    // 填过去所有状态一个样，点状态图不动、上滑没穿过过程。
    // 缺的态用图层基础值（不填就是基础值）。锁屏设的值照旧沿用到解锁。
    if (/^Unlock/.test(st)) continue;
    for (const o of ovs || []) {
      const k = `${o.targetId}|${o.keyPath}`;
      if (have.has(k)) continue;
      if (o.keyPath === 'speed' || o.keyPath === 'timeOffset') continue;
      if (o.value == null) continue;
      have.add(k);
      filled.push(o);
    }
  }
  list = filled;
  for (const o of list) {
    const target = findById(rootCopy, o.targetId?.trim()) || findById(rootCopy, o.targetId);
    if (!target) continue;
    const kp = (o.keyPath || '').toLowerCase();
    const v = o.value;
    if (kp === 'position.y' && typeof v === 'number') {
      target.position = { ...target.position, y: v };
    } else if (kp === 'position.x' && typeof v === 'number') {
      target.position = { ...target.position, x: v };
    } else if (kp === 'zposition' && typeof v === 'number') {
      target.zPosition = v;
    } else if (kp === 'bounds.size.width' && typeof v === 'number') {
      target.size = { ...target.size, w: v };
    } else if (kp === 'bounds.size.height' && typeof v === 'number') {
      target.size = { ...target.size, h: v };
    } else if (kp === 'transform.scale.xy' && typeof v === 'number') {
      target.scale = v;
    } else if (kp === 'transform.scale' && typeof v === 'number') {
      // 状态里的 transform.scale（比如兰叶花开锁屏 0.681）：之前没接，图层一直按原尺寸画。
      target.scale = v;
    } else if ((kp === 'transform.rotation' || kp === 'transform.rotation.z') && typeof v === 'number') {
      target.rotation = v;
    } else if (kp === 'transform.rotation.x' && typeof v === 'number') {
      target.rotationX = v;
    } else if (kp === 'transform.rotation.y' && typeof v === 'number') {
      target.rotationY = v;
    } else if (kp === 'opacity' && typeof v === 'number') {
      target.opacity = v;
    } else if (kp === 'cornerradius' && typeof v === 'number') {
      target.cornerRadius = v;
    } else if (kp === 'borderwidth' && typeof v === 'number') {
      target.borderWidth = v;
    } else if (kp === 'fontsize' && typeof v === 'number') {
      (target as TextLayer).fontSize = v;
    } else if (kp === 'backgroundcolor' && typeof v === 'string') {
      target.backgroundColor = v;
    } else if (kp === 'bordercolor' && typeof v === 'string') {
      target.borderColor = v;
    } else if (kp === 'color' && typeof v === 'string') {
      (target as TextLayer).color = v;
    }
  }
  return rootCopy;
};
