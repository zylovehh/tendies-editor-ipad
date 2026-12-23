// 静止浮动：不上滑时上下/左右循环飘，锁屏/桌面单独开关、休眠不动。
//
// 做法统一走外壳图层（跟人物变形 morphIdleRoot 同一套）：浮动动画挂在
// 一层铺满父画布的外壳上，图层本身的位置/动画一条不动。
// 以前普通图层是把 position.x/y 循环动画直接挂在图层上，毛病一串：
// - 图层带跳跃/一滑就透明这类时间轴（speed=0 定格）时，浮动动画被
//   定格冻住不动；浮动的 speed 开关覆盖又把时间轴解冻，上滑 scrub 乱掉。
// - 浮动和跳跃都写 position.y，两条动画同 keyPath 互相盖，图层被拽回
//   浮动中心那个固定位置，落点/选好的位置全不对。
// - 图层在锁屏/桌面位置不一样时，浮动中心只有一个，另一边就偏。
// 外壳铺满父层、中心在父层正中，动画只挪外壳 ±幅度，图层在外壳里
// 站哪就围着哪飘；拖图层、改落点都不用动浮动。锁屏/桌面开关是外壳的
// speed 覆盖（九个状态名全写，分态项目也生效），不碰图层自己的 speed。
import type { Animation, AnyLayer } from "./ca/types";

export type IdleMotion = "none" | "vertical" | "horizontal";

export type IdleState = {
  motion: IdleMotion;
  amplitude: number;
  duration: number;
  lockedFloat: boolean;
  homeFloat: boolean;
  // 浮动实际作用的那层（变形时间轴/时间轴外层/选中层本身）
  targetId: string | null;
  // 外壳 id（还没加浮动时是将来会用的 id）
  wrapperId: string | null;
  // 旧版直接挂在图层上的浮动（编辑时自动换成外壳）
  legacyDirect: boolean;
};

type Overrides = Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>;

export const idleWrapperIdFor = (targetId: string) =>
  targetId === "morphTimeline" ? "morphIdleRoot" : `idleRoot-${targetId}`;

export function isIdleWrapper(layer: AnyLayer | undefined | null): boolean {
  if (!layer) return false;
  if ((layer as any).idleRootFor) return true;
  return layer.id === "morphIdleRoot" || layer.id.startsWith("idleRoot-");
}

function pathTo(layers: AnyLayer[] | undefined, id: string): AnyLayer[] | null {
  for (const l of layers || []) {
    if (l.id === id) return [l];
    if (l.children?.length) {
      const sub = pathTo(l.children, id);
      if (sub) return [l, ...sub];
    }
  }
  return null;
}

function findById(layers: AnyLayer[] | undefined, id: string): AnyLayer | undefined {
  return pathTo(layers, id)?.slice(-1)[0];
}

// 浮动作用到哪层：
// - 选中层在人物变形时间轴里（含时间轴/外壳本身）：整个变形。
// - 选中层在别的时间轴里（跳跃补的时间轴、带进度特效、一滑就透明、
//   开花）：最外层那个时间轴。外壳包在时间轴外面才不会被定格冻住，
//   也不会拿 speed 覆盖去解冻时间轴。
// - 已经在浮动外壳里：外壳包的那层（改参数不套娃）。
// - 其它：选中层本身。
export function idleTargetIdFor(layers: AnyLayer[] | undefined, selectedId: string | null | undefined): string | null {
  if (!selectedId) return null;
  const path = pathTo(layers, selectedId);
  if (!path) return null;
  const selected = path[path.length - 1];
  if (selected.name === "FLOATING" || selected.name === "BACKGROUND") return null;
  if (path.some((l) => l.id === "morphTimeline")) return "morphTimeline";
  if (isIdleWrapper(selected)) {
    return (selected as any).idleRootFor || selected.children?.[0]?.id || null;
  }
  const timeline = path.find((l) => (l as any).speed === 0 && (l as any).timeOffset !== undefined);
  if (timeline) return timeline.id;
  const wrapper = path.find((l) => isIdleWrapper(l));
  if (wrapper) return (wrapper as any).idleRootFor || wrapper.children?.[0]?.id || selectedId;
  return selectedId;
}

const isIdleAnim = (layer: AnyLayer | undefined, a: any): boolean => {
  if (!a) return false;
  if (a.idleMotion) return true;
  // 导回/导入的包里 idleMotion 标记不进 CAML，动画回来没标记。
  // 外壳本来就是浮动专用层，它身上的 position.x/y 无限循环动画
  // 只可能是浮动，无标记也认；不然归一化拿覆盖值折叠、动画中心
  // 对不上，人物位置被推偏（2026-12-23 巨人包导入实测 cy632）。
  return !!layer && isIdleWrapper(layer)
    && a.enabled !== false
    && (a.keyPath === "position.x" || a.keyPath === "position.y")
    && a.infinite === 1
    && Array.isArray(a.values)
    && a.values.filter((v: any) => typeof v === "number").length >= 2;
};

const idleAnimOf = (layer: AnyLayer | undefined) =>
  layer?.animations?.find((a) => isIdleAnim(layer, a));

function speedOf(overrides: Overrides | undefined, targetId: string | null, state: string): number | undefined {
  if (!targetId) return undefined;
  for (const name of [state, `${state} Light`, `${state} Dark`]) {
    const o = (overrides?.[name] || []).find((x) => x.targetId === targetId && x.keyPath === "speed");
    if (o) return Number(o.value);
  }
  return undefined;
}

// 动画页读当前浮动设置：先看外壳，没有再看旧版直接挂图层的那条。
export function idleStateOf(
  layers: AnyLayer[] | undefined,
  selectedId: string | null | undefined,
  overrides: Overrides | undefined,
): IdleState {
  const targetId = idleTargetIdFor(layers, selectedId);
  const wrapperId = targetId ? idleWrapperIdFor(targetId) : null;
  const wrapper = wrapperId ? findById(layers, wrapperId) : undefined;
  const target = targetId ? findById(layers, targetId) : undefined;
  const wrapperAnim = idleAnimOf(wrapper);
  const directAnim = wrapperAnim ? undefined : idleAnimOf(target);
  const anim = wrapperAnim || directAnim;
  const nums = (anim?.values || []).filter((v): v is number => typeof v === "number");
  const speedTarget = wrapperAnim ? wrapperId : targetId;
  return {
    motion: !anim ? "none" : anim.keyPath === "position.y" ? "vertical" : "horizontal",
    amplitude: nums.length ? Math.round((Math.max(...nums) - Math.min(...nums)) / 2) : 6,
    duration: anim?.durationSeconds ?? 3.2,
    lockedFloat: speedOf(overrides, speedTarget, "Locked") !== 0,
    homeFloat: speedOf(overrides, speedTarget, "Unlock") !== 0,
    targetId,
    wrapperId,
    legacyDirect: !!directAnim,
  };
}

// 正弦浮动：以前是 [0, +幅度, 0, -幅度, 0] 三角波线性插值，到顶/到底
// 突然反向，看着一顿一顿；正弦到两头自然慢下来。25 个点存模型里，
// 导出再密集烘焙成 181 个（serializeLayer 环境循环那套）。
export function idleAnimationFor(
  motion: Exclude<IdleMotion, "none">,
  amplitude: number,
  durationSeconds: number,
  centerX: number,
  centerY: number,
): Animation {
  const amp = Math.min(24, Math.max(1, Math.round(amplitude) || 6));
  const duration = Math.min(8, Math.max(1, Math.round(durationSeconds * 10) / 10 || 3.2));
  const center = motion === "vertical" ? centerY : centerX;
  const points = 25;
  const values: number[] = [];
  const keyTimes: number[] = [];
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    keyTimes.push(Math.round(t * 1000) / 1000);
    values.push(Math.round((center + amp * Math.sin(2 * Math.PI * t)) * 1000) / 1000);
  }
  return {
    enabled: true,
    keyPath: motion === "vertical" ? "position.y" : "position.x",
    values,
    keyTimes,
    durationSeconds: duration,
    fillMode: "both",
    infinite: 1,
    speed: 1,
    calculationMode: "linear",
    beginTimeSeconds: 0,
    idleMotion: true,
  } as Animation;
}

export type IdlePlan = {
  layers: AnyLayer[];
  stateOverrides: Overrides;
  targetId: string;
  wrapperId: string;
};

// 算一次浮动变更（加/改/去掉）：返回新图层树 + 新覆盖，调用方落文档。
// motion 传 "none" = 去掉浮动、拆外壳，图层恢复原样（旧版直接挂的
// 那条和它写的 speed 覆盖一起清）。
export function planIdleChange(opts: {
  layers: AnyLayer[];
  stateOverrides?: Overrides;
  selectedId: string;
  motion: IdleMotion;
  amplitude?: number;
  durationSeconds?: number;
  lockedFloat?: boolean;
  homeFloat?: boolean;
  canvasWidth: number;
  canvasHeight: number;
}): IdlePlan | null {
  const { layers, selectedId, motion } = opts;
  const targetId = idleTargetIdFor(layers, selectedId);
  if (!targetId) return null;
  const wrapperId = idleWrapperIdFor(targetId);
  const path = pathTo(layers, targetId);
  if (!path) return null;
  const target = path[path.length - 1];
  const parent = path.length > 1 ? path[path.length - 2] : undefined;
  const existingWrapper = parent && isIdleWrapper(parent) && parent.id === wrapperId ? parent : undefined;

  // 旧版直接挂在图层上的浮动动画去掉，换外壳（或关掉时一起清）。
  const strippedTarget: AnyLayer = {
    ...target,
    animations: (target.animations || []).filter((a) => !(a as any).idleMotion),
  } as AnyLayer;

  const replaceInTree = (list: AnyLayer[], id: string, replacement: AnyLayer): AnyLayer[] =>
    list.map((l) => {
      if (l.id === id) return replacement;
      if (l.children?.length) return { ...l, children: replaceInTree(l.children, id, replacement) } as AnyLayer;
      return l;
    });

  // speed 覆盖先把外壳和图层自己的旧值全清（九个状态名都清），
  // 开浮动时再按开关写外壳的九个。
  const nextOverrides: Overrides = {};
  for (const [state, list] of Object.entries(opts.stateOverrides || {})) {
    nextOverrides[state] = list.filter(
      (o) => !(o.keyPath === "speed" && (o.targetId === wrapperId || o.targetId === targetId)),
    );
  }

  if (motion === "none") {
    const nextLayers = existingWrapper
      ? replaceInTree(layers, wrapperId, strippedTarget)
      : replaceInTree(layers, targetId, strippedTarget);
    return { layers: nextLayers, stateOverrides: nextOverrides, targetId, wrapperId };
  }

  const amplitude = opts.amplitude ?? 6;
  const duration = opts.durationSeconds ?? 3.2;
  let wrapper: AnyLayer;
  if (existingWrapper) {
    // 改参数：外壳位置不动（用户拖过外壳就围着拖到的地方飘），
    // 动画中心跟着外壳现在的位置。
    wrapper = {
      ...existingWrapper,
      name: motion === "vertical" ? "静止浮动（上下）" : "静止浮动（左右）",
      idleRootFor: targetId,
      animations: [idleAnimationFor(
        motion, amplitude, duration,
        existingWrapper.position?.x ?? opts.canvasWidth / 2,
        existingWrapper.position?.y ?? opts.canvasHeight / 2,
      )],
      children: [strippedTarget],
    } as AnyLayer;
  } else {
    // 新外壳铺满父层：父层是画布根就铺满画布，是组/时间轴就铺满它。
    // 图层坐标原样不动，视觉位置一点不变。
    const parentW = parent?.size?.w || opts.canvasWidth;
    const parentH = parent?.size?.h || opts.canvasHeight;
    wrapper = {
      id: wrapperId,
      name: motion === "vertical" ? "静止浮动（上下）" : "静止浮动（左右）",
      type: "basic",
      position: { x: parentW / 2, y: parentH / 2 },
      zPosition: target.zPosition ?? 0,
      size: { w: parentW, h: parentH },
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      cornerRadius: 0,
      opacity: 1,
      visible: true,
      speed: 1,
      geometryFlipped: 0,
      idleRootFor: targetId,
      animations: [idleAnimationFor(motion, amplitude, duration, parentW / 2, parentH / 2)],
      children: [strippedTarget],
    } as unknown as AnyLayer;
  }
  const nextLayers = existingWrapper
    ? replaceInTree(layers, wrapperId, wrapper)
    : replaceInTree(layers, targetId, wrapper);

  const speeds: Record<string, number> = {
    Locked: opts.lockedFloat === false ? 0 : 1,
    Unlock: opts.homeFloat === false ? 0 : 1,
    Sleep: 0,
  };
  for (const [state, value] of Object.entries(speeds)) {
    for (const name of [state, `${state} Light`, `${state} Dark`]) {
      nextOverrides[name] = [
        ...(nextOverrides[name] || []),
        { targetId: wrapperId, keyPath: "speed", value },
      ];
    }
  }
  return { layers: nextLayers, stateOverrides: nextOverrides, targetId, wrapperId };
}

// 脏外壳归一化：外壳上若留着位置/缩放/透明度/旋转覆盖（旧版能选中
// 外壳拖动缩放时写进去的），预览和装机叠着算、位置大小对不上；直接
// 剥掉又会让人物跳到别处（2026-12-23 巨人对照包锁屏高了、桌面靠左）。
// 这里把外壳+人物合成后的位置/大小/透明度/旋转折进人物层自己的
// 覆盖，外壳只留 speed/timeOffset/zPosition 开关，浮动动画中心对齐
// 外壳模型位置。折完预览和导出同一套数值，人物站位不变。
// 干净外壳（无非开关覆盖、动画中心对齐、模型缩放/透明/旋转为默认）
// 原样返回，不动正常项目。幂等：折过再跑是空操作。
export function normalizeIdleWrappers(
  layers: AnyLayer[],
  stateOverrides: Overrides | undefined,
): { layers: AnyLayer[]; stateOverrides: Overrides } {
  const overrides: Overrides = {};
  for (const [state, list] of Object.entries(stateOverrides || {})) {
    overrides[state] = [...(list || [])];
  }
  const KEEP = new Set(["speed", "timeOffset", "zPosition"]);
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const ovVal = (state: string | null, targetId: string, keyPaths: string[]): number | undefined => {
    if (!state) return undefined;
    const names = [state, state.replace(/\s(Light|Dark)$/, "")];
    for (const name of names) {
      const hit = (overrides[name] || []).find(
        (o) => o.targetId === targetId && keyPaths.includes(o.keyPath) && typeof o.value === "number",
      );
      if (hit) return hit.value as number;
    }
    return undefined;
  };
  const setOv = (state: string, targetId: string, keyPath: string, value: number) => {
    const list = overrides[state] || (overrides[state] = []);
    const idx = list.findIndex((o) => o.targetId === targetId && o.keyPath === keyPath);
    const entry = { targetId, keyPath, value: Math.round(value * 100000) / 100000 };
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
  };

  const walk = (list: AnyLayer[]): AnyLayer[] =>
    (list || []).map((layer) => {
      const withChildren = layer.children?.length
        ? ({ ...layer, children: walk(layer.children) } as AnyLayer)
        : layer;
      if (!isIdleWrapper(withChildren) || !withChildren.children?.length) return withChildren;
      const wrapper: any = withChildren;
      const anim = idleAnimOf(wrapper);
      const animVals = (anim?.values || []).filter((v): v is number => typeof v === "number");
      const animCenter = animVals.length ? (Math.max(...animVals) + Math.min(...animVals)) / 2 : undefined;
      const animAxis = anim?.keyPath === "position.y" ? "y" : anim?.keyPath === "position.x" ? "x" : null;
      const modelPos = { x: num(wrapper.position?.x, 0), y: num(wrapper.position?.y, 0) };
      const modelScale = num(wrapper.scale, 1);
      const modelOpacity = num(wrapper.opacity, 1);
      const modelRotation = num(wrapper.rotation, 0);
      const dirtyOverrides = Object.values(overrides).some((list) =>
        list.some((o) => o.targetId === wrapper.id && !KEEP.has(o.keyPath)),
      );
      const animOffCenter =
        animAxis !== null && animCenter !== undefined && Math.abs(animCenter - modelPos[animAxis]) > 0.01;
      // 旧包导回的浮动值是整数（181 个已满、导出不再密集烘焙，原样带出）：
      // 幅度只有几 pt 时整数一格一格跳，人物浮动看着卡顿（2026-12-23
      // 巨人包实测 values 全整数）。认出来就按正弦小数重生。
      const animIntegerStepped =
        animVals.length >= 2
        && animVals.every((v) => Number.isInteger(v))
        && Math.max(...animVals) > Math.min(...animVals);
      const modelDirty = modelScale !== 1 || modelOpacity !== 1 || modelRotation !== 0;
      if (!dirtyOverrides && !animOffCenter && !modelDirty && !animIntegerStepped) return withChildren;

      // 合成：外壳有效值（浮动轴上动画中心说了算，覆盖值被动画盖住）
      // + 人物有效值 -> 人物新值。外壳归一后位置=模型位置、缩放=1。
      const compose = (state: string | null, child: any) => {
        const wSize = {
          w: ovVal(state, wrapper.id, ["bounds.size.width"]) ?? num(wrapper.size?.w, 0),
          h: ovVal(state, wrapper.id, ["bounds.size.height"]) ?? num(wrapper.size?.h, 0),
        };
        const anchor = { x: num(wrapper.anchorPoint?.x, 0.5), y: num(wrapper.anchorPoint?.y, 0.5) };
        const boundsCenter = { x: anchor.x * wSize.w, y: anchor.y * wSize.h };
        // 折完外壳尺寸回模型尺寸，人物坐标的锚点原点也得按模型尺寸算；
        // 还拿覆盖尺寸的锚点当原点，人物中心会偏锚点×(覆盖宽-模型宽)。
        const modelBoundsCenter = {
          x: anchor.x * num(wrapper.size?.w, 0),
          y: anchor.y * num(wrapper.size?.h, 0),
        };
        const wPos = {
          x: ovVal(state, wrapper.id, ["position.x"]) ?? modelPos.x,
          y: ovVal(state, wrapper.id, ["position.y"]) ?? modelPos.y,
        };
        if (animAxis && animCenter !== undefined) wPos[animAxis] = animCenter;
        const wScale = ovVal(state, wrapper.id, ["transform.scale.xy", "transform.scale"]) ?? modelScale;
        const wOpacity = ovVal(state, wrapper.id, ["opacity"]) ?? modelOpacity;
        const wRotation = ovVal(state, wrapper.id, ["transform.rotation.z"]) ?? modelRotation;
        const cPos = {
          x: ovVal(state, child.id, ["position.x"]) ?? num(child.position?.x, 0),
          y: ovVal(state, child.id, ["position.y"]) ?? num(child.position?.y, 0),
        };
        const cScale = ovVal(state, child.id, ["transform.scale.xy", "transform.scale"]) ?? num(child.scale, 1);
        const cOpacity = ovVal(state, child.id, ["opacity"]) ?? num(child.opacity, 1);
        const cRotation = ovVal(state, child.id, ["transform.rotation.z"]) ?? num(child.rotation, 0);
        const rad = (wRotation * Math.PI) / 180;
        const dx = (cPos.x - boundsCenter.x) * wScale;
        const dy = (cPos.y - boundsCenter.y) * wScale;
        const center = {
          x: wPos.x + dx * Math.cos(rad) - dy * Math.sin(rad),
          y: wPos.y + dx * Math.sin(rad) + dy * Math.cos(rad),
        };
        return {
          position: {
            x: modelBoundsCenter.x + (center.x - modelPos.x),
            y: modelBoundsCenter.y + (center.y - modelPos.y),
          },
          scale: wScale * cScale,
          opacity: wOpacity * cOpacity,
          rotation: wRotation + cRotation,
        };
      };

      const states = Object.keys(overrides);
      const children = wrapper.children.map((child: any) => {
        // 模型值折叠（基础状态/缺覆盖状态的落点）
        const base = compose(null, child);
        const nextChild: any = {
          ...child,
          position: base.position,
          scale: base.scale,
          opacity: base.opacity,
          rotation: base.rotation,
        };
        // 各状态覆盖折叠：只写本来就有人物/外壳覆盖的状态，
        // 没覆盖的状态继续走模型值，不凭空多写。
        for (const state of states) {
          const touched = (overrides[state] || []).some(
            (o) => (o.targetId === wrapper.id && !KEEP.has(o.keyPath)) || o.targetId === child.id,
          );
          if (!touched) continue;
          const folded = compose(state, child);
          setOv(state, child.id, "position.x", folded.position.x);
          setOv(state, child.id, "position.y", folded.position.y);
          setOv(state, child.id, "transform.scale.xy", folded.scale);
          setOv(state, child.id, "opacity", folded.opacity);
          // 折完正好抵消成 0 也要写：不写的话人物旧的旋转覆盖还留着，
          // 外壳那份剥掉了、人物这份没清，装机就多转一截。没旧覆盖
          // 又抵消成 0 的不凭空多写，免得没事多一条状态值。
          if (folded.rotation !== 0 || ovVal(state, child.id, ["transform.rotation.z"]) !== undefined) {
            setOv(state, child.id, "transform.rotation.z", folded.rotation);
          }
        }
        return nextChild;
      });

      // 外壳非开关覆盖全剥，动画中心对齐模型位置，模型缩放/透明/旋转回默认。
      for (const state of Object.keys(overrides)) {
        overrides[state] = overrides[state].filter(
          (o) => !(o.targetId === wrapper.id && !KEEP.has(o.keyPath)),
        );
      }
      const animations = (wrapper.animations || []).map((a: any) => {
        if (!isIdleAnim(wrapper, a) || animCenter === undefined || !animAxis) return a;
        if (animIntegerStepped) {
          return idleAnimationFor(
            animAxis === "y" ? "vertical" : "horizontal",
            (Math.max(...animVals) - Math.min(...animVals)) / 2,
            a.durationSeconds ?? 3.2,
            modelPos.x,
            modelPos.y,
          );
        }
        const shift = modelPos[animAxis] - animCenter;
        // 导入回来没标记的顺手补上，后面动画页/改参数都认得出。
        if (Math.abs(shift) < 0.01) return a.idleMotion ? a : { ...a, idleMotion: true };
        return {
          ...a,
          idleMotion: true,
          values: (a.values || []).map((v: any) =>
            typeof v === "number" ? Math.round((v + shift) * 100000) / 100000 : v,
          ),
        };
      });
      return {
        ...wrapper,
        children,
        animations,
        scale: 1,
        opacity: 1,
        rotation: 0,
      } as AnyLayer;
    });

  return { layers: walk(layers || []), stateOverrides: overrides };
}
