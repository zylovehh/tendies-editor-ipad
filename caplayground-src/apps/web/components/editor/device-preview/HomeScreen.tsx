import React from "react";
import { Phone } from "lucide-react";
import { TopBar } from "./LockScreen";
import {
  HOME_DOCK_ICONS, homeScreenLayout, clamp01,
  type HomeIconDef,
} from "@/lib/home-screen";

// 真机桌面（解锁态）：状态栏 + Dock，桌面不摆图标，壁纸露全。
// Dock 随解锁进度从底部滑上来淡入落位，贴近真机解锁那一下。
// 纯展示层，不接手势：解锁态顶部下拉回锁屏的手势区在 DevicePreview 里单独盖在上面。
// Dock 四图标照真机样子自己画：电话绿底白实心话筒、信息绿底白实心气泡带尾巴、
// 浏览器白底蓝圈刻度+红蓝指针斜指东北、音乐白底红音符。

function DockGlyph({ def, size }: { def: HomeIconDef; size: number }) {
  const s = size * 0.62;
  switch (def.glyph) {
    case "phone":
      return <Phone size={s} color="#ffffff" fill="#ffffff" strokeWidth={1.3} />;
    case "compass":
      // 白底 + 蓝色实心指南针盘 + 白刻度 + 红白双色指针斜指东北（照截图）
      return (
        <svg width={s * 1.3} height={s * 1.3} viewBox="0 0 100 100">
          <defs>
            <radialGradient id="dock-compass" cx="38%" cy="32%" r="80%">
              <stop offset="0%" stopColor="#4db2ff" />
              <stop offset="100%" stopColor="#0a63e8" />
            </radialGradient>
          </defs>
          <circle cx="50" cy="50" r="46" fill="url(#dock-compass)" />
          {Array.from({ length: 24 }).map((_, i) => {
            const a = (i / 24) * Math.PI * 2;
            const long = i % 6 === 0;
            const r1 = long ? 34 : 38;
            return (
              <line key={i} x1={50 + Math.cos(a) * r1} y1={50 + Math.sin(a) * r1}
                x2={50 + Math.cos(a) * 43} y2={50 + Math.sin(a) * 43}
                stroke="#ffffff" strokeWidth={long ? 3 : 1.8} strokeLinecap="round" opacity={long ? 1 : 0.75} />
            );
          })}
          <polygon points="78,22 57,57 43,43" fill="#fc3c44" />
          <polygon points="22,78 43,43 57,57" fill="#ffffff" />
          <circle cx="50" cy="50" r="4.5" fill="#ffffff" stroke="#0a63e8" strokeWidth="1.5" />
        </svg>
      );
    case "folder":
      // 深色半透圆角框里 3+2 小图标（照截图文件夹）
      return (
        <div className="grid" style={{ gridTemplateColumns: `repeat(3, ${size * 0.21}px)`, gap: size * 0.055 }}>
          {["#ffffff", "#2f9df4", "#fc3c44", "#8e8e93", "#ffd60a"].map((c, i) => (
            <div key={i} className="flex items-center justify-center" style={{ width: size * 0.21, height: size * 0.21, borderRadius: size * 0.055, background: c }}>
              {i === 4 ? (
                <span style={{ width: size * 0.1, height: size * 0.1, borderRadius: "50%", background: "conic-gradient(#ff5e8a,#ff9a3d,#ffd60a,#34c759,#0a84ff,#bf5af2,#ff5e8a)" }} />
              ) : i === 2 ? (
                <span style={{ color: "#fff", fontSize: size * 0.13, lineHeight: 1, fontWeight: 700 }}>♪</span>
              ) : i === 1 ? (
                <span style={{ width: size * 0.12, height: size * 0.09, borderRadius: 2, background: "#bfe3ff" }} />
              ) : i === 3 ? (
                <span style={{ width: size * 0.11, height: size * 0.11, borderRadius: "50%", border: `${Math.max(1.5, size * 0.025)}px solid #fff` }} />
              ) : (
                <span style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
                  {[0,1,2,3].map((d) => <span key={d} style={{ width: size * 0.04, height: size * 0.04, borderRadius: "50%", background: "#0a84ff" }} />)}
                </span>
              )}
            </div>
          ))}
        </div>
      );
    case "wechat":
      // 绿底双气泡：大泡左上、小泡右下，各带两只眼睛（照截图自己画）
      return (
        <svg width={s * 1.35} height={s * 1.35} viewBox="0 0 100 100">
          <g fill="#ffffff">
            <ellipse cx="40" cy="42" rx="30" ry="24" />
            <polygon points="22,60 18,76 36,63" />
            <ellipse cx="66" cy="64" rx="24" ry="19" />
            <polygon points="80,78 84,90 68,80" />
          </g>
          <g fill="#07c160">
            <circle cx="30" cy="40" r="4" /><circle cx="50" cy="40" r="4" />
            <circle cx="58" cy="62" r="3.4" /><circle cx="74" cy="62" r="3.4" />
          </g>
        </svg>
      );
  }
}

function DockIcon({ def, size }: { def: HomeIconDef; size: number }) {
  return (
    <div
      data-dock-icon={def.name}
      className="relative flex items-center justify-center shrink-0"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.235,
        background: `linear-gradient(180deg, ${def.from} 0%, ${def.to} 100%)`,
        boxShadow: "0 1px 4px rgba(0,0,0,0.28), inset 0 0 0 0.5px rgba(0,0,0,0.08)",
      }}
    >
      <DockGlyph def={def} size={size} />
      {def.badge != null && (
        <span data-dock-badge={def.badge} className="absolute flex items-center justify-center rounded-full text-white font-semibold"
          style={{ top: -size * 0.14, right: -size * 0.14, minWidth: size * 0.36, height: size * 0.36, padding: `0 ${size * 0.07}px`, background: "#ff3b30", fontSize: size * 0.24, lineHeight: 1, boxShadow: "0 1px 4px rgba(0,0,0,0.3)" }}>
          {def.badge}
        </span>
      )}
    </div>
  );
}

export default function HomeScreen({
  width,
  height,
  uiScale,
  unlockProgress,
}: {
  width: number;
  height: number;
  uiScale: number;
  /** 0 = 锁屏，1 = 桌面落位 */
  unlockProgress: number;
}) {
  const p = clamp01(unlockProgress);
  const L = homeScreenLayout(width, height);
  // Dock 滑入：进度后半段才完全落位。
  const dockP = clamp01((p - 0.25) / 0.75);
  const dockEase = 1 - Math.pow(1 - dockP, 3);
  return (
    <div data-home-screen className="absolute inset-0 flex flex-col text-white pointer-events-none select-none">
      {/* 状态栏：时间 + 信号/WiFi/电池，随解锁淡入 */}
      <div style={{ opacity: clamp01(p * 1.6) }}>
        <TopBar showTopBar uiScale={uiScale} />
      </div>

      <div className="flex-1" />

      {/* 分页点：Dock 上方一排小点，照真机（5 点，距 Dock 顶约 43pt）。 */}
      <div
        data-home-page-dots
        className="flex justify-center"
        style={{
          gap: 8 * uiScale,
          paddingBottom: 34 * uiScale,
          opacity: dockEase,
          transform: `translateY(${(1 - dockEase) * (L.dockH + L.bottomPad + 16)}px)`,
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className="rounded-full"
            style={{
              width: 7 * uiScale, height: 7 * uiScale,
              background: i === 2 ? "#ffffff" : "rgba(255,255,255,0.45)",
            }}
          />
        ))}
      </div>

      {/* Dock：毛玻璃底 + 四个图标，无名称 */}
      <div
        className="flex justify-center"
        style={{
          paddingBottom: L.bottomPad,
          opacity: dockEase,
          transform: `translateY(${(1 - dockEase) * (L.dockH + L.bottomPad + 16)}px)`,
        }}
      >
        <div
          data-unlock-dock
          className="grid"
          style={{
            gridTemplateColumns: `repeat(4, ${L.dockIcon}px)`,
            gap: L.dockGap,
            padding: `${L.dockPadY}px ${L.dockPadX}px`,
            borderRadius: L.dockH * 0.38,
            // 液态玻璃浮条（照真机截图）：很透、透壁纸，边缘一圈亮高光，
            // 上沿最亮、底部一点暗色调压住图标。真折射 WKWebView 做不了，
            // 用低模糊+高饱和+亮边叠出来。
            background: "linear-gradient(160deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.05) 38%, rgba(24,28,38,0.16) 72%, rgba(14,18,26,0.28) 100%)",
            backdropFilter: "blur(14px) saturate(1.7) brightness(1.08)",
            WebkitBackdropFilter: "blur(14px) saturate(1.7) brightness(1.08)",
            boxShadow: "inset 0 1.5px 1px rgba(255,255,255,0.85), inset 0 -1px 1px rgba(255,255,255,0.35), inset 1px 0 1px rgba(255,255,255,0.3), inset -1px 0 1px rgba(255,255,255,0.3), inset 0 0 0 0.5px rgba(255,255,255,0.35), 0 10px 32px rgba(0,0,0,0.38)",
          }}
        >
          {HOME_DOCK_ICONS.map((def) => (
            <DockIcon key={def.name} def={def} size={L.dockIcon} />
          ))}
        </div>
      </div>

      {/* 主屏底部横条：和锁屏同一条（157×5pt 纯白、距底 27pt），
          解锁落位后在 Dock 下方。 */}
      <div
        data-home-homebar
        className="absolute left-1/2 rounded-full bg-white"
        style={{
          width: 139 * uiScale, height: 4.4 * uiScale,
          bottom: 24 * uiScale,
          transform: "translateX(-50%)",
          opacity: dockEase,
        }}
      />
    </div>
  );
}
