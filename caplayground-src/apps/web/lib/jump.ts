// 跳跃动画：选个图层点一下就加上，参数在检查器动画页里调。
// 默认跟上滑进度走，不循环：锁屏站着 -> 上滑先蹲下蓄力 -> 蹦起来 ->
// 落地压扁 -> 小回弹 -> 站稳到桌面。也能切成循环跳（自己一直跳，
// 跳到落点再跳回来）。可调：跳高、方向、落点左右/上下、压扁程度、
// 回弹高度、空中大小、空中旋转、空中透明度、时长、跟进度/循环。
// 跟进度的做法跟开花/特效带进度同一套时间轴：图层自己变时间轴
// （speed=0 定格 + timeOffset 三态覆盖），手指上滑时主管喂连续解锁
// 进度，切换动画把 timeOffset 从锁屏值刷到解锁值，跳跃关键帧跟着
// 进度 scrub——滑多少跳多少、停住定格、回滑倒退。预览靠
// stateTransitions 里的 timeOffset 切换 scrub，导出靠三态 timeOffset
// 覆盖派生切换（export-ca buildTransitions），两边不用另写。
// 图层已经在别的时间轴里（变形/开花/带进度的特效）或自己就是时间轴
// （一滑就透明补的）时，不再补自己的时间轴，只加关键帧，由外层进度
// 推，不然自己的 timeOffset 会盖掉外层的、别的 scrub 全乱；这种图层
// 也切不了循环（外层时间轴定格着，循环动画会被冻住），只能跟进度。
import type { Animation, AnyLayer, CAStateTransition, CAStateTransitions } from "./ca/types";

// 跳跃默认时长（秒）：跟开花/变形时间轴一样 2 秒，上滑全程走完这一跳。
export const JUMP_TIMELINE_SECONDS = 2;

export type JumpDirection = "up" | "left" | "right";
export type JumpMode = "progress" | "loop";

export type JumpSettings = {
  // 跳多高（pt）
  height: number;
  // 起跳方向：原地向上 / 向左跳 / 向右跳（改方向会把落点左右设到对应位置，
  // 之后还能用落点滑杆细调）
  direction: JumpDirection;
  // 落点相对起点的偏移（pt）：landX 正数往右，landY 正数往下
  landX: number;
  landY: number;
  // 压扁程度：0 不压扁，1 默认，最大 2 压得很扁（空中拉长也跟着变）
  squash: number;
  // 回弹高度：落地后小跳的高度占跳高的比例 0~0.6
  rebound: number;
  // 空中大小倍率 0.5~2：跳到最高时变这么大（1 不变），落地恢复原大小
  size: number;
  // 空中旋转（度）：蹦到最高时歪的角度，落地摆回来
  rotation: number;
  // 空中不透明度 0~1：1 不变，调低就是跳起来变淡、落地恢复
  opacity: number;
  // 一跳的时长（秒）：跟进度时是时间轴总长，循环时是一轮的时长
  duration: number;
  // 跳几下到落点（1~10）：多下时落点路程分段，每下往落点挪一段；
  // 循环时跳过去几下、再跳回来几下。
  count: number;
  // 跟上滑进度 / 循环跳
  mode: JumpMode;
};

// 跳多高（pt）默认值：按图层高度算，小图跳得相对高、大图封顶，
// 不然整屏大图一跳飞出画面。最少 28pt，保证看得出在跳。
export function jumpHopHeight(layerHeight: number): number {
  const h = Number.isFinite(layerHeight) && layerHeight > 0 ? layerHeight : 100;
  return Math.round(Math.min(110, Math.max(28, h * 0.35)) * 10) / 10;
}

export function defaultJumpSettings(layer: AnyLayer): JumpSettings {
  return {
    height: jumpHopHeight(layer.size?.h ?? 100),
    direction: "up",
    landX: 0,
    landY: 0,
    squash: 1,
    rebound: 0.18,
    size: 1,
    rotation: 3.5,
    opacity: 1,
    duration: JUMP_TIMELINE_SECONDS,
    count: 1,
    mode: "progress",
  };
}

// 图层上存的参数 + 默认值合并（老项目/没存过的字段用默认）。
export function jumpSettingsOf(layer: AnyLayer): JumpSettings {
  return { ...defaultJumpSettings(layer), ...((layer as any).jumpSettings || {}) };
}

// 这层有没有跳跃动画（按钮靠它判断加还是去掉）。
export function hasJumpAnimation(layer: AnyLayer | undefined | null): boolean {
  return !!layer?.animations?.some((a) => (a as any).jumpMotion);
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

export function normalizeJumpSettings(s: JumpSettings): JumpSettings {
  return {
    height: Math.round(clamp(s.height, 0, 240)),
    direction: s.direction === "left" || s.direction === "right" ? s.direction : "up",
    // 落点能手动拖图层选（解锁态拖），范围要够拖到画面另一头。
    landX: Math.round(clamp(s.landX, -500, 500)),
    landY: Math.round(clamp(s.landY, -500, 500)),
    squash: Math.round(clamp(s.squash, 0, 2) * 100) / 100,
    rebound: Math.round(clamp(s.rebound, 0, 0.6) * 100) / 100,
    size: Math.round(clamp(s.size ?? 1, 0.5, 2) * 100) / 100,
    rotation: Math.round(clamp(s.rotation, -30, 30) * 10) / 10,
    opacity: Math.round(clamp(s.opacity, 0, 1) * 100) / 100,
    duration: Math.round(clamp(s.duration, 0.6, 4) * 10) / 10,
    count: Math.round(clamp(s.count ?? 1, 1, 10)),
    mode: s.mode === "loop" ? "loop" : "progress",
  };
}

// 生成跳跃关键帧动画，都带 jumpMotion 标记，去掉时只删这几条，
// 用户自己的动画一条不动。
// position.y 的值是模型坐标：geometryFlipped=0 时 y 朝上（往上跳是加），
// =1 时 y 朝下（往上跳是减）。蹲下/落地时缩放绕中心压扁，脚会离地，
// 所以位置同时往下沉半个压扁量，脚贴着地。
// 跟进度 7 个时间点：站着/蹲/最高/落地/回弹/沉一下/站稳（终点在落点）。
// 循环 9 个：跳到落点站稳后再跳回起点，一轮接一轮不 snap。
export function jumpAnimationsFor(
  layer: AnyLayer,
  geometryFlipped: 0 | 1,
  settings: JumpSettings,
  timelineSeconds?: number,
): Animation[] {
  const s = normalizeJumpSettings(settings);
  const duration = timelineSeconds && timelineSeconds > 0 ? timelineSeconds : s.duration;
  const loop = s.mode === "loop";
  const baseX = layer.position?.x ?? 0;
  const baseY = layer.position?.y ?? 0;
  const height = layer.size?.h ?? 100;
  const up = geometryFlipped === 0 ? 1 : -1;
  const baseScale = layer.scale ?? 1;
  const baseRotation = layer.rotation ?? 0;
  const baseOpacity = layer.opacity ?? 1;
  const rot = (s.rotation * Math.PI) / 180;

  // 每个阶段的缩放：蹲压扁/空中拉长/落地压扁/回弹/沉一下。
  // 编辑器序列化只认统一缩放（transform.scale），压扁/拉长用整体缩放
  // 代替，跟小橘子跳跃特效同一写法。
  const squatScale = 1 - 0.14 * s.squash;
  const stretchScale = (1 + 0.08 * s.squash) * s.size;
  const landScale = 1 - 0.12 * s.squash;
  const reboundScale = 1 + 0.04 * s.squash;
  const settleScale = 1 - 0.02 * s.squash;
  const drop = (scale: number) => (height * (1 - scale)) / 2;

  type Phase = { kt: number; x: number; yUp: number; scale: number; rot: number; op: number };
  // x/yUp 是相对起点的屏幕偏移（x 正往右，yUp 正往上）；落点偏移
  // landY 正往下，所以终点 yUp = -landY。
  const landYUp = -s.landY;
  // 跳几下：1 下用原来那套阶段；多下时落点路程分段，每下蹲/蹦/落地/
  // 小回弹/沉一下，往落点挪一段，最后一站稳在落点。循环时跳过去
  // count 下、再跳回来 count 下，一轮接一轮不 snap。
  const hopPhases = (fromFrac: number, toFrac: number, hopHeight: number, rotSign: number): Array<Omit<Phase, "kt"> & { f: number }> => {
    const at = (frac: number) => ({ x: s.landX * frac, yUp: landYUp * frac });
    const from = at(fromFrac);
    const to = at(toFrac);
    const mid = at((fromFrac + toFrac) / 2);
    return [
      { f: 0, x: from.x, yUp: from.yUp, scale: 1, rot: 0, op: 1 },
      { f: 0.18, x: from.x - (to.x - from.x) * 0.04, yUp: from.yUp - drop(squatScale), scale: squatScale, rot: -rot * 0.5 * rotSign, op: 1 },
      { f: 0.45, x: mid.x, yUp: mid.yUp + hopHeight - drop(stretchScale), scale: stretchScale, rot: rot * rotSign, op: s.opacity },
      { f: 0.72, x: to.x, yUp: to.yUp - drop(landScale), scale: landScale, rot: -rot * 0.66 * rotSign, op: 1 },
      { f: 0.86, x: to.x, yUp: to.yUp + hopHeight * s.rebound - drop(reboundScale), scale: reboundScale, rot: rot * 0.33 * rotSign, op: 1 },
      { f: 1, x: to.x, yUp: to.yUp - drop(settleScale), scale: settleScale, rot: 0, op: 1 },
    ];
  };
  const multiPhases = (): Phase[] => {
    const hops: Array<{ from: number; to: number; h: number; sign: number }> = [];
    for (let i = 0; i < s.count; i++) hops.push({ from: i / s.count, to: (i + 1) / s.count, h: s.height, sign: 1 });
    if (loop) {
      for (let i = 0; i < s.count; i++) hops.push({ from: 1 - i / s.count, to: 1 - (i + 1) / s.count, h: s.height * 0.65, sign: -1 });
    }
    const out: Phase[] = [];
    hops.forEach((hop, hi) => {
      for (const ph of hopPhases(hop.from, hop.to, hop.h, hop.sign)) {
        if (hi > 0 && ph.f === 0) continue; // 上一下的沉一下就是这一下的起点
        out.push({ ...ph, kt: Math.round(((hi + ph.f) / hops.length) * 1000) / 1000 });
      }
    });
    // 终点站稳：跟进度停在落点，循环回到起点，原大小不歪。
    const last = out[out.length - 1];
    out[out.length - 1] = { ...last, kt: 1, yUp: loop ? 0 : landYUp, x: loop ? 0 : s.landX, scale: 1, rot: 0, op: 1 };
    return out;
  };
  const phases: Phase[] = s.count > 1 ? multiPhases() : loop
    ? [
        { kt: 0, x: 0, yUp: 0, scale: 1, rot: 0, op: 1 },
        { kt: 0.12, x: -s.landX * 0.04, yUp: -drop(squatScale), scale: squatScale, rot: -rot * 0.5, op: 1 },
        { kt: 0.28, x: s.landX * 0.55, yUp: s.height + landYUp * 0.55 - drop(stretchScale), scale: stretchScale, rot, op: s.opacity },
        { kt: 0.42, x: s.landX, yUp: landYUp - drop(landScale), scale: landScale, rot: -rot * 0.66, op: 1 },
        { kt: 0.52, x: s.landX, yUp: landYUp + s.height * s.rebound - drop(reboundScale), scale: reboundScale, rot: rot * 0.33, op: 1 },
        { kt: 0.62, x: s.landX, yUp: landYUp - drop(settleScale), scale: settleScale, rot: 0, op: 1 },
        { kt: 0.78, x: s.landX * 0.45, yUp: s.height * 0.65 + landYUp * 0.45 - drop(stretchScale), scale: stretchScale, rot: -rot, op: s.opacity },
        { kt: 0.9, x: 0, yUp: -drop(landScale), scale: landScale, rot: rot * 0.4, op: 1 },
        { kt: 1, x: 0, yUp: 0, scale: 1, rot: 0, op: 1 },
      ]
    : [
        { kt: 0, x: 0, yUp: 0, scale: 1, rot: 0, op: 1 },
        { kt: 0.18, x: -s.landX * 0.04, yUp: -drop(squatScale), scale: squatScale, rot: -rot * 0.5, op: 1 },
        { kt: 0.42, x: s.landX * 0.55, yUp: s.height + landYUp * 0.55 - drop(stretchScale), scale: stretchScale, rot, op: s.opacity },
        { kt: 0.62, x: s.landX, yUp: landYUp - drop(landScale), scale: landScale, rot: -rot * 0.66, op: 1 },
        { kt: 0.76, x: s.landX, yUp: landYUp + s.height * s.rebound - drop(reboundScale), scale: reboundScale, rot: rot * 0.33, op: 1 },
        { kt: 0.88, x: s.landX, yUp: landYUp - drop(settleScale), scale: settleScale, rot: 0, op: 1 },
        { kt: 1, x: s.landX, yUp: landYUp, scale: 1, rot: 0, op: 1 },
      ];
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const anim = (keyPath: Animation["keyPath"], values: number[]): Animation => ({
    enabled: true,
    keyPath,
    values: values.map(r3),
    keyTimes: phases.map((p) => p.kt),
    durationSeconds: duration,
    fillMode: "both",
    infinite: loop ? 1 : 0,
    ...(loop ? {} : { repeatDurationSeconds: duration }),
    speed: 1,
    calculationMode: "linear",
    beginTimeSeconds: 0,
    jumpMotion: true,
  });
  const out: Animation[] = [
    anim("position.x", phases.map((p) => baseX + p.x)),
    anim("position.y", phases.map((p) => baseY + up * p.yUp)),
    anim("transform.scale", phases.map((p) => p.scale * baseScale)),
  ];
  if (s.rotation !== 0) {
    out.push(anim("transform.rotation.z", phases.map((p) => baseRotation + p.rot)));
  }
  // 空中透明度没调（=1）就不加这条，免得盖掉用户自己的不透明度动画。
  if (s.opacity < 1) {
    out.push(anim("opacity", phases.map((p) => baseOpacity * p.op)));
  }
  return out;
}

// 手动拖图层定起点/落点：锁屏（和休眠）拖的是起点，落点在桌面上的
// 绝对位置不动，落点偏移反着改；解锁拖的是落点，起点不动，落点偏移
// 顺着改。dx/dy 是图层模型坐标的拖动量（position.y 的方向跟
// geometryFlipped 有关：0 时 y 朝上、1 时朝下；landY 正数往下，
// 所以换算带 up 符号）。方向跟着落点左右走，面板按钮不 stale。
export function jumpDragSettings(
  settings: JumpSettings,
  dx: number,
  dy: number,
  target: "start" | "landing",
  geometryFlipped: 0 | 1,
): JumpSettings {
  const s = normalizeJumpSettings(settings);
  const up = geometryFlipped === 0 ? 1 : -1;
  const landX = target === "landing" ? s.landX + dx : s.landX - dx;
  const landY = target === "landing" ? s.landY - up * dy : s.landY + up * dy;
  const next = normalizeJumpSettings({ ...s, landX, landY });
  next.direction = next.landX < -10 ? "left" : next.landX > 10 ? "right" : "up";
  return next;
}

// 三态 timeOffset 覆盖：九个状态名全写（分态项目也生效，
// 跟特效三态开关修好的写法一致）。只写 timeOffset，不碰不透明度，
// 用户自己设的锁屏/桌面显隐不动。解锁端走满一趟但差 0.01 秒
// （跟特效带进度同一写法），终点姿势看不出来。
export function jumpOverridesFor(
  layerId: string,
  duration: number = JUMP_TIMELINE_SECONDS,
): Record<string, Array<{ targetId: string; keyPath: string; value: number }>> {
  const end = Math.max(0, Math.round((duration - 0.01) * 1000) / 1000);
  const at = (timeOffset: number) => [{ targetId: layerId, keyPath: "timeOffset", value: timeOffset }];
  return {
    Locked: at(0),
    "Locked Light": at(0),
    "Locked Dark": at(0),
    Unlock: at(end),
    "Unlock Light": at(end),
    "Unlock Dark": at(end),
    Sleep: at(0),
    "Sleep Light": at(0),
    "Sleep Dark": at(0),
  };
}

// 预览用的状态切换：上滑时 timeOffset 跟手指进度走，回锁刷回来
// （解锁 2 秒、回锁 1.6 秒，跟开花/特效带进度同一套）。
// 导出那边从覆盖派生同一套，不用这份。
export function jumpTransitionsFor(
  layerId: string,
  duration: number = JUMP_TIMELINE_SECONDS,
): CAStateTransition[] {
  const end = Math.max(0, Math.round((duration - 0.01) * 1000) / 1000);
  const el = (from: number, to: number, dur: number) => ({
    targetId: layerId,
    keyPath: "timeOffset",
    animation: {
      type: "CABasicAnimation",
      keyPath: "timeOffset",
      duration: dur,
      fillMode: "both",
      removedOnCompletion: 1 as const,
      fromValue: from,
      toValue: to,
    },
  });
  return [
    { fromState: "Locked", toState: "Unlock", elements: [el(0, end, 2)] },
    { fromState: "Sleep", toState: "Unlock", elements: [el(0, end, 2)] },
    { fromState: "Unlock", toState: "Locked", elements: [el(end, 0, 1.6)] },
    { fromState: "Unlock", toState: "Sleep", elements: [el(end, 0, 1.6)] },
    { fromState: "Locked", toState: "Sleep", elements: [] },
    { fromState: "Sleep", toState: "Locked", elements: [] },
  ] as CAStateTransition[];
}

export type JumpPlan = {
  patch: Record<string, unknown>;
  stateOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined;
  stateTransitions: CAStateTransitions | undefined;
  // 切不了循环之类的问题，有值时调用方提示用户、不要应用 patch。
  error?: string;
};

// 算一次跳跃变更（加/改参数/去掉）要写的图层 patch + 状态覆盖 + 预览切换。
// settings 传 null = 去掉跳跃。ancestorTimeline 是祖先链上最近的时间轴
// （含这层自己），没有传 undefined；overrides/transitions 是当前文档的。
// activeState 是当前选中的状态：首次加跳跃时采用用户在这个状态里摆好的
// 位置当起点（见下面 firstAdd）。拖动定起点/落点走 dragJumpLayer，
// 那条路图层已经有跳跃、不会重复采用。
export function planJumpChange(opts: {
  layer: AnyLayer;
  ancestorTimeline?: AnyLayer;
  stateOverrides?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>;
  stateTransitions?: CAStateTransitions;
  settings: JumpSettings | null;
  geometryFlipped: 0 | 1;
  activeState?: string;
}): JumpPlan {
  const { layer, ancestorTimeline, settings, geometryFlipped } = opts;
  const kept = (layer.animations || []).filter((a) => !(a as any).jumpMotion);
  const ownTimelineAdded = !!(layer as any).jumpTimelineAdded;
  // 外层时间轴（不是我们补的）：这层被它推着，只能跟进度。
  const outerTimeline = ancestorTimeline && !(ancestorTimeline.id === layer.id && ownTimelineAdded)
    ? ancestorTimeline
    : undefined;

  const stripOwnTimeline = (): JumpPlan => {
    const orig = (layer as any).jumpOrigTimeline ?? {};
    const stripped: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
    for (const [state, list] of Object.entries(opts.stateOverrides || {})) {
      stripped[state] = list.filter(
        (o) => !(o.targetId === layer.id && o.keyPath === "timeOffset"));
    }
    return {
      patch: {
        speed: orig.speed,
        timeOffset: orig.timeOffset,
        actions: orig.actions,
        jumpTimelineAdded: undefined,
        jumpOrigTimeline: undefined,
      },
      stateOverrides: stripped,
      stateTransitions: ((opts.stateTransitions || []) as CAStateTransitions).filter(
        (t) => !((t.elements || []).length > 0 &&
          (t.elements || []).every((e) => e.targetId === layer.id && e.keyPath === "timeOffset")),
      ),
    };
  };

  if (!settings) {
    // 去掉跳跃：只删跳跃关键帧和存的参数；时间轴是我们补的才拆，
    // 外层时间轴的不动。
    const base: JumpPlan = {
      patch: { animations: kept, jumpSettings: undefined },
      stateOverrides: opts.stateOverrides,
      stateTransitions: opts.stateTransitions,
    };
    if (!ownTimelineAdded) return base;
    const strip = stripOwnTimeline();
    return { ...strip, patch: { ...base.patch, ...strip.patch } };
  }

  // 首次加跳跃：用户先在某个状态（锁屏/解锁/休眠）里把图层拖到想要的
  // 位置，那个位置写在状态覆盖 position.x/position.y 里，图层基础位置
  // 还是固定/默认位置。直接按基础位置生成关键帧，图层就会弹回固定
  // 位置。首次添加时把当前状态摆好的位置采用成基础位置（缺哪轴用
  // 基础位置那轴；基础状态或没覆盖就用基础位置），落点默认就在原地
  // （其他状态里种下的基础位置不是落点，不能误读成跳回固定位置，
  // 落点之后切解锁态拖图层定）。已有跳跃改参数不重复采用、不重置位置。
  const firstAdd = !hasJumpAnimation(layer);
  let effLayer = layer;
  let adoptedPosition: { x: number; y: number } | undefined;
  if (firstAdd && opts.activeState && opts.activeState !== "Base State") {
    const list = opts.stateOverrides?.[opts.activeState] || [];
    const ox = list.find((o) => o.targetId === layer.id && o.keyPath === "position.x")?.value;
    const oy = list.find((o) => o.targetId === layer.id && o.keyPath === "position.y")?.value;
    if (typeof ox === "number" || typeof oy === "number") {
      adoptedPosition = {
        x: typeof ox === "number" ? ox : (layer.position?.x ?? 0),
        y: typeof oy === "number" ? oy : (layer.position?.y ?? 0),
      };
      effLayer = { ...layer, position: adoptedPosition };
    }
  }
  const s = normalizeJumpSettings(
    firstAdd ? { ...settings, landX: 0, landY: 0 } : settings,
  );
  // 加上跳跃后这层在各状态的 position 覆盖清掉（跟拖动定起点/落点
  // 一致）：位置由基础位置 + 跳跃关键帧决定，旧覆盖留着会跟动画打架，
  // 预览/导出弹回老地方。改参数时也清，免得旧版留下的覆盖一直打架；
  // 其他覆盖（opacity、timeOffset 等）不动。
  const clearPositionOverrides = (
    overrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
  ) => {
    if (!overrides) return overrides;
    const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
    for (const [state, list] of Object.entries(overrides)) {
      out[state] = list.filter(
        (o) => !(o.targetId === layer.id && (o.keyPath === "position.x" || o.keyPath === "position.y")),
      );
    }
    return out;
  };
  const positionPatch = adoptedPosition ? { position: adoptedPosition } : {};
  if (s.mode === "loop" && outerTimeline) {
    return {
      patch: {},
      stateOverrides: opts.stateOverrides,
      stateTransitions: opts.stateTransitions,
      error: "这层在变形/特效的时间轴里，循环跳会被定格住，只能跟上滑进度。把图层拖出那组再切循环。",
    };
  }

  if (s.mode === "loop") {
    // 循环跳：关键帧自己循环播，不需要时间轴；之前补过时间轴就拆掉。
    const base: JumpPlan = {
      patch: {
        animations: [...kept, ...jumpAnimationsFor(effLayer, geometryFlipped, s)],
        jumpSettings: s,
        ...positionPatch,
      },
      stateOverrides: clearPositionOverrides(opts.stateOverrides),
      stateTransitions: opts.stateTransitions,
    };
    if (!ownTimelineAdded) return base;
    const strip = stripOwnTimeline();
    return { ...strip, patch: { ...base.patch, ...strip.patch }, stateOverrides: clearPositionOverrides(strip.stateOverrides) };
  }

  // 跟进度：在外层时间轴里就只加关键帧，时长跟外层解锁走满的
  // timeOffset 对齐（开花/变形 2 秒、带进度特效按它自己的时长）。
  if (outerTimeline) {
    const end = (opts.stateOverrides?.["Unlock"] || [])
      .find((o) => o.targetId === outerTimeline.id && o.keyPath === "timeOffset")?.value;
    const duration = typeof end === "number" && end > 0.3 ? Math.round(end * 1000) / 1000 : JUMP_TIMELINE_SECONDS;
    return {
      patch: {
        animations: [...kept, ...jumpAnimationsFor(effLayer, geometryFlipped, s, duration)],
        jumpSettings: s,
        ...positionPatch,
      },
      stateOverrides: clearPositionOverrides(opts.stateOverrides),
      stateTransitions: opts.stateTransitions,
    };
  }

  // 自己补时间轴（或已经是我们补的，改参数时覆盖/切换按新时长重写）。
  const merged: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = { ...(opts.stateOverrides || {}) };
  for (const [state, list] of Object.entries(jumpOverridesFor(layer.id, s.duration))) {
    const curList = [...(merged[state] || [])];
    for (const o of list) {
      const idx = curList.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
      if (idx >= 0) curList[idx] = o;
      else curList.push(o);
    }
    merged[state] = curList;
  }
  const keptTr = ((opts.stateTransitions || []) as CAStateTransitions).filter(
    (t) => !((t.elements || []).length > 0 &&
      (t.elements || []).every((e) => e.targetId === layer.id && e.keyPath === "timeOffset")),
  );
  for (const w of jumpTransitionsFor(layer.id, s.duration)) {
    const isEmpty = (w.elements || []).length === 0;
    if (isEmpty && keptTr.some((t) => t.fromState === w.fromState && t.toState === w.toState && (t.elements || []).length === 0)) continue;
    keptTr.push(w);
  }
  return {
    patch: {
      animations: [...kept, ...jumpAnimationsFor(effLayer, geometryFlipped, s)],
      jumpSettings: s,
      ...positionPatch,
      speed: 0,
      timeOffset: 0,
      actions: [{
        type: "CABasicAnimation",
        keyPath: "timeOffset",
        duration: JUMP_TIMELINE_SECONDS,
        fillMode: "both",
        removedOnCompletion: 1,
      }],
      jumpTimelineAdded: true,
      jumpOrigTimeline: ownTimelineAdded
        ? (layer as any).jumpOrigTimeline
        : {
            speed: (layer as any).speed,
            timeOffset: (layer as any).timeOffset,
            actions: (layer as any).actions ? [...(layer as any).actions] : undefined,
          },
    },
    stateOverrides: clearPositionOverrides(merged),
    stateTransitions: keptTr,
  };
}

// 祖先链上最近的时间轴（含这层自己）：speed=0 且有 timeOffset 的层。
export function findTimelineHolder(path: AnyLayer[]): AnyLayer | undefined {
  return [...path].reverse().find(
    (l) => (l as any).speed === 0 && (l as any).timeOffset !== undefined);
}
