// 真机桌面预览共用数据：屏幕预览（DOM）和录制视频（canvas）画同一套
// Dock 图标、顺序、配色，两边效果一致。桌面只留 Dock，不摆图标网格，
// 壁纸本身露全。图标图形都是自己画的简单符号，不贴任何现成的商标图。

export type HomeIconGlyph = "phone" | "compass" | "folder" | "wechat";

export interface HomeIconDef {
  name: string;
  glyph: HomeIconGlyph;
  /** 图标底色渐变（上→下） */
  from: string;
  to: string;
  /** 符号颜色 */
  fg: string;
  /** 右上角红色角标数字（照用户桌面截图） */
  badge?: number;
}

/** Dock 里四个照用户桌面截图：电话（角标6）/ 浏览器 / 文件夹 / 微信（角标22）。 */
export const HOME_DOCK_ICONS: HomeIconDef[] = [
  { name: "电话", glyph: "phone", from: "#5ee86a", to: "#12c93e", fg: "#ffffff", badge: 6 },
  { name: "Safari", glyph: "compass", from: "#ffffff", to: "#eef3fa", fg: "#1c7ef2" },
  { name: "文件夹", glyph: "folder", from: "rgba(58,58,64,0.72)", to: "rgba(38,38,44,0.78)", fg: "#ffffff" },
  { name: "微信", glyph: "wechat", from: "#2ee06a", to: "#07c160", fg: "#ffffff", badge: 22 },
];

/**
 * 按屏幕宽高算 Dock 排布：图标边长、间距基准、Dock 高、底部留白。
 * 手机图标 60、iPad 76；窄屏按格宽缩，保证 Dock 不溢出。
 */
export function homeScreenLayout(width: number, height: number) {
  const cols = width >= 700 ? 6 : width >= 520 ? 5 : 4;
  const sidePad = Math.max(16, width * 0.055);
  const cellW = (width - sidePad * 2) / cols;
  const dockIcon = Math.min(cols >= 6 ? 76 : 60, cellW * 0.74);
  // Dock 尺寸照真机量测（440×956 换算到 390 画布）：框 391×123pt
  // →346×109，图标 68pt→60，图标圆心距 95pt→84（间隙 24），
  // 左右内边距约 17、上下约 24.5，底边距屏底 15pt→13.3。
  // 以图标边长为基准缩放，iPad 大图标时整套跟着放大。
  const u = dockIcon / 60;
  const dockPadX = 17.4 * u;
  const dockPadY = 24.5 * u;
  const dockGap = 24.2 * u;
  const dockH = dockIcon + dockPadY * 2;
  const bottomPad = Math.max(10, 13.3 * u);
  return { cellW, dockIcon, dockPadX, dockPadY, dockGap, dockH, bottomPad };
}

export const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
