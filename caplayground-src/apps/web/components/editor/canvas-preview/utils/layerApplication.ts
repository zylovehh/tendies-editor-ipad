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
  // 补值来源顺序固定 Locked 先、Sleep 次、Unlock 最后，和导出属性组/
  // 过渡的补值口径一致（lib/ca/state-value）：不固定时谁先被编辑、
  // 对象里谁排前面谁填，预览和装机又会对不上。
  const sourceRank = (st: string) => {
    const base = String(st).replace(/\s(Light|Dark)$/, '');
    const baseRank = base === 'Locked' ? 0 : base === 'Sleep' ? 1 : base === 'Unlock' ? 2 : 3;
    const variantRank = /\sLight$/.test(st) ? 1 : /\sDark$/.test(st) ? 2 : 0;
    return baseRank * 10 + variantRank;
  };
  const sources = Object.entries(overrides).sort((a, b) => sourceRank(a[0]) - sourceRank(b[0]));
  for (const [st, ovs] of sources) {
    if (st === state) continue;
    // 解锁态的值不往锁屏/休眠填：只在解锁设了石洞放大+透明时，
    // 填过去所有状态一个样，点状态图不动、上滑没穿过过程。
    // 缺的态用图层基础值（不填就是基础值）。锁屏设的值照旧沿用到解锁。
    // 例外：speed 只往同基础态的 Light/Dark 变体填（Unlock -> Unlock Light），
    // 不跨态，下面逐条判。
    const unlockCrossState = /^Unlock/.test(st) &&
      String(st).replace(/\s(Light|Dark)$/, '') !== String(state).replace(/\s(Light|Dark)$/, '');
    if (unlockCrossState) continue;
    for (const o of ovs || []) {
      if (/^Unlock/.test(st) && o.keyPath !== 'speed') continue;
      const k = `${o.targetId}|${o.keyPath}`;
      if (have.has(k)) continue;
      if (o.keyPath === 'timeOffset') continue;
      // speed（浮动开关）只从同基础态的变体填：Unlock Light 缺 speed 时
      // 认 Unlock 写的，不能拿 Locked 的 1 填过去把桌面浮动又打开。
      if (o.keyPath === 'speed' &&
        String(st).replace(/\s(Light|Dark)$/, '') !== String(state).replace(/\s(Light|Dark)$/, '')) continue;
      if (o.value == null) continue;
      have.add(k);
      filled.push(o);
    }
  }
  list = filled;
  // 静止浮动外壳只认 speed 开关，和导出剥外壳非 speed 覆盖对齐：
  // 外壳上的 position/scale 覆盖装机时会和人物自己的叠着缩两次，
  // 预览若照单全收又会跟修好的导出对不上（2026-12-23 巨人包实证）。
  const idleWrapperIds = new Set<string>();
  const collectIdleWrappers = (ls: any[]) => {
    for (const l of ls || []) {
      if (l?.idleRootFor || l?.id === 'morphIdleRoot' || String(l?.id || '').startsWith('idleRoot-')) idleWrapperIds.add(l.id);
      if (l?.children?.length) collectIdleWrappers(l.children);
    }
  };
  collectIdleWrappers(rootCopy as any[]);
  for (const o of list) {
    if (idleWrapperIds.has(o.targetId) && o.keyPath !== 'speed' && o.keyPath !== 'zPosition' && o.keyPath !== 'timeOffset') continue;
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
    } else if (kp === 'transform.scale.x' && typeof v === 'number') {
      (target as any).scaleX = v;
    } else if (kp === 'transform.scale.y' && typeof v === 'number') {
      (target as any).scaleY = v;
    } else if ((kp === 'transform.rotation' || kp === 'transform.rotation.z') && typeof v === 'number') {
      target.rotation = v;
    } else if (kp === 'transform.rotation.x' && typeof v === 'number') {
      target.rotationX = v;
    } else if (kp === 'transform.rotation.y' && typeof v === 'number') {
      target.rotationY = v;
    } else if (kp === 'timeoffset' && typeof v === 'number') {
      // 时间轴外壳的稳态定格点（落雪太阳/云 Locked=0、Unlock=2）：
      // 以前覆盖应用不认 timeOffset，全靠切换 toValue 反推，切换写法
      // 对不上时解锁态还是 0，上滑太阳跳云不动。覆盖本身就是稳态值，直接认。
      (target as any).timeOffset = v;
    } else if (kp === 'speed' && typeof v === 'number') {
      // 静止浮动锁屏/桌面开关就是外壳 speed 覆盖：预览也要认，
      // 不然关了桌面浮动，预览里还飘、跟真机对不上。
      (target as any).speed = v;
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
