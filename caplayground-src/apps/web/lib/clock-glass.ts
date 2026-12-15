// 液态玻璃时钟共用：屏幕预览（CSS 渐变裁字）和录制 canvas（渐变填充）
// 用同一套玻璃渐变——上沿亮、中间透出壁纸、下沿回一点光，边缘再描一圈高光。
// 用户调的时钟颜色是玻璃的色调，粗细/透明度/拉长/位置照旧由调用方管。

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) {
    const m3 = /^#?([0-9a-f]{3})$/i.exec((hex || "").trim());
    if (!m3) return null;
    const [r, g, b] = m3[1].split("").map((c) => parseInt(c + c, 16));
    return { r, g, b };
  }
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbaOf(color: string, alpha: number): string {
  const rgb = hexToRgb(color);
  if (!rgb) return color;
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})`;
}

/** 玻璃字身渐变停靠点：[位置, 不透明度]，颜色用用户调的时钟色。
 * 照系统液态玻璃：字身大部分是低不透明的银白、透出壁纸，
 * 只有上沿和下沿回光；太实就成了纯白实字、太灰就蒙。 */
export const GLASS_STOPS: Array<[number, number]> = [
  [0, 0.55],
  [0.1, 0.3],
  [0.32, 0.11],
  [0.58, 0.07],
  [0.84, 0.16],
  [1, 0.38],
];

// 时钟字体样式（照系统锁屏自定义那套：几种字形可选）：
// 圆润/默认/衬线/粗黑/细长/等宽，屏幕预览和录制 canvas 共用同一份字体栈。
export interface ClockStyle { id: string; name: string; fontFamily: string; sampleWeight: number }
export const CLOCK_STYLES: ClockStyle[] = [
  { id: "rounded", name: "圆润", fontFamily: "ui-rounded, 'SF Pro Rounded', -apple-system, sans-serif", sampleWeight: 700 },
  { id: "default", name: "默认", fontFamily: "-apple-system, 'SF Pro Display', sans-serif", sampleWeight: 700 },
  { id: "serif", name: "衬线", fontFamily: "Georgia, 'Times New Roman', serif", sampleWeight: 700 },
  { id: "heavy", name: "粗黑", fontFamily: "'Arial Black', -apple-system, sans-serif", sampleWeight: 900 },
  { id: "condensed", name: "细长", fontFamily: "'Arial Narrow', 'Helvetica Neue Condensed', -apple-system, sans-serif", sampleWeight: 600 },
  { id: "mono", name: "等宽", fontFamily: "ui-monospace, Menlo, monospace", sampleWeight: 700 },
];
export function clockStyleById(id: string): ClockStyle {
  return CLOCK_STYLES.find((s) => s.id === id) ?? CLOCK_STYLES[0];
}

/** CSS 版玻璃渐变（background-clip:text 裁到字形上）。 */
export function glassTextGradient(color: string): string {
  const stops = GLASS_STOPS.map(([pos, a]) => `${rgbaOf(color, a)} ${Math.round(pos * 100)}%`).join(", ");
  return `linear-gradient(180deg, ${stops})`;
}

/** 顶部镜面高光渐变：只亮上沿一小截，下边全透。 */
export function glassHighlightGradient(): string {
  return "linear-gradient(180deg, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.35) 14%, rgba(255,255,255,0) 34%)";
}

/** 底部回光渐变：只亮下沿一小截（玻璃下边缘折射回的光）。 */
export function glassBottomGradient(): string {
  return "linear-gradient(180deg, rgba(255,255,255,0) 72%, rgba(255,255,255,0.28) 90%, rgba(255,255,255,0.85) 100%)";
}

/** 锁屏日期照系统中文：12月15日周二 · 丙午年冬月初七（农历用 Intl 中国历算）。 */
export function clockDateString(now = new Date()): string {
  const weeks = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const base = `${now.getMonth() + 1}月${now.getDate()}日${weeks[now.getDay()]}`;
  try {
    const lunar = new Intl.DateTimeFormat("zh-Hans-u-ca-chinese", { dateStyle: "full" }).format(now);
    // 形如 2026丙午年十一月初七星期二
    const m = /([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]年)(.+?)(星期|$)/.exec(lunar);
    if (m) {
      let md = m[2];
      md = md.replace("十一月", "冬月").replace("十二月", "腊月");
      return `${base} · ${m[1]}${md}`;
    }
  } catch { /* 算不了农历就只显公历 */ }
  return base;
}
