// 改图层位置/旋转/缩放时，关键帧动画跟着平移同样的差值。
// 关键帧里存的是绝对值（跳跃动画的位置就是加跳跃时图层站的地方），
// 只改图层本身、不平移动画，播/预览时动画会把图层拽回老位置，
// 看着就是拖不动、松手弹回去。几何页输入框和画布拖动都走这里。
// 只平移已启用的动画；没动画被平移时返回 null，调用方就不用写 animations。
export function shiftAnimationValues(
  animations: any[] | undefined | null,
  shifts: Array<{ keyPath: string; delta: number }>,
): any[] | null {
  if (!Array.isArray(animations)) return null;
  let changed = false;
  const next = animations.map((a: any) => {
    if (!a?.enabled || !Array.isArray(a.values) || a.values.length === 0) return a;
    const matching = shifts.filter(
      (s) =>
        s.delta !== 0 &&
        (a.keyPath === s.keyPath ||
          (s.keyPath === "position.x" && a.keyPath === "position") ||
          (s.keyPath === "position.y" && a.keyPath === "position")),
    );
    if (matching.length === 0) return a;
    changed = true;
    if (a.keyPath === "position") {
      // position 一条动画同时带 x/y，拖动时两个方向的差值都要加上。
      const dx = matching.find((s) => s.keyPath === "position.x")?.delta ?? 0;
      const dy = matching.find((s) => s.keyPath === "position.y")?.delta ?? 0;
      return {
        ...a,
        values: (a.values as any[]).map((v: any) =>
          v && typeof v === "object" && "x" in v && "y" in v
            ? { ...v, x: v.x + dx, y: v.y + dy }
            : v,
        ),
      };
    }
    const delta = matching[0].delta;
    return {
      ...a,
      values: (a.values as any[]).map((v: any) =>
        typeof v === "number" ? v + delta : v,
      ),
    };
  });
  return changed ? next : null;
}
