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
 * 照系统液态玻璃：字身是实心的磨砂玻璃，银白半透、壁纸颜色透进来
 * 被糊住，上沿最亮、中间透一点、下沿回光。中间不透明度不能太低，
 * 低了就只剩描边、成空心字（2026-12-21 哥哥看截图指出不像液态，
 * 根子就是中间只有 0.07）；太实又成纯白实字，没玻璃感。 */
export const GLASS_STOPS: Array<[number, number]> = [
  [0, 0.88],
  [0.1, 0.66],
  [0.3, 0.45],
  [0.55, 0.38],
  [0.82, 0.48],
  [1, 0.7],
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
  // 兜底用默认体（真机时钟是默认无衬线，不是圆体）。
  return CLOCK_STYLES.find((s) => s.id === id) ?? CLOCK_STYLES.find((s) => s.id === "default") ?? CLOCK_STYLES[0];
}

/** CSS 版玻璃渐变（background-clip:text 裁到字形上）。 */
export function glassTextGradient(color: string): string {
  const stops = GLASS_STOPS.map(([pos, a]) => `${rgbaOf(color, a)} ${Math.round(pos * 100)}%`).join(", ");
  return `linear-gradient(180deg, ${stops})`;
}

/** 顶部镜面高光渐变：只亮上沿一小截，下边全透。字身填实后高光收一点，
 * 不然上沿一片死白、跟字身断层。 */
export function glassHighlightGradient(): string {
  return "linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.28) 14%, rgba(255,255,255,0) 32%)";
}

/** 底部回光渐变：只亮下沿一小截（玻璃下边缘折射回的光）。 */
export function glassBottomGradient(): string {
  return "linear-gradient(180deg, rgba(255,255,255,0) 78%, rgba(255,255,255,0.18) 92%, rgba(255,255,255,0.5) 100%)";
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
