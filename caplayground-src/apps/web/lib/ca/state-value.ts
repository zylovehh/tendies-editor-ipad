// 三态缺值补法，和预览同一口径，单文件属性组与状态过渡共用：
// 本态有值用本态；缺值先拿 Locked 填（Locked 本身缺时拿 Sleep 填），
// Unlock 的值不往 Locked/Sleep 填（只在解锁设的放大/透明填过去，
// 上滑就没有穿过过程了）；三态都没设才落图层模型值。
// speed/timeOffset 不走这里：它们是时间轴开关，各自专用处理。
export function effectiveStateValue(
  values: Partial<Record<string, number>>,
  state: string,
  model: number | undefined,
): number | undefined {
  if (typeof values[state] === "number") return values[state];
  if (state !== "Locked" && typeof values.Locked === "number") return values.Locked;
  if (state === "Locked" && typeof values.Sleep === "number") return values.Sleep;
  if (state === "Unlock" && typeof values.Sleep === "number") return values.Sleep;
  return model;
}
