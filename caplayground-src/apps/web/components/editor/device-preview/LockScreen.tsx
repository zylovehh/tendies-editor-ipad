import { useLocalStorage } from "@/hooks/use-local-storage";
import { Camera, Flashlight } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { glassTextGradient, glassHighlightGradient, glassBottomGradient, rgbaOf, clockStyleById, clockDateString } from "@/lib/clock-glass";

interface LockScreenProps {
  onHomeBarMouseDown?: (e: React.MouseEvent) => void;
  onHomeBarTouchStart?: (e: React.TouchEvent) => void;
  isDragging?: boolean;
  homeBarTranslateY?: number;
  showTopBar?: boolean;
  showBottomBar?: boolean;
  showButtons?: boolean;
  /**
   * 锁屏 UI 缩放比：按预览框高度相对三圈框里最高那圈算
   * （Duo 画布：iPhone 竖屏 1、竖屏 0.99、横屏 0.48；手机画布：iPhone 竖屏 1）。
   * 时钟/日期/按钮/顶栏/横条都按这个比缩，横屏框矮才装得下；竖屏两档基本不变。
   */
  uiScale?: number;
  /**
   * 预览框在画布里的纵向偏移（cropY）：深景开着时时钟走 portal 进画布坐标系，
   * 要把框顶对齐回来，不然横屏下时钟全在框外。非 portal 的时钟在框坐标系里，不用补。
   */
  frameYOffset?: number;
  /** 深景强制开（查看器只看模式）：人物浮动层压在时钟前面，不看本地开关存的值。 */
  forceDepth?: boolean;
}

const getTime = () => {
  const now = new Date();
  const hours = now.getHours();
  const minutes = now.getMinutes().toString().padStart(2, '0');
  const displayHours = hours;
  return { now, hours, minutes, displayHours };
}

export default function IOSLockScreen({
  onHomeBarMouseDown,
  onHomeBarTouchStart,
  isDragging = false,
  homeBarTranslateY = 0,
  showTopBar = true,
  showBottomBar = true,
  showButtons = true,
  uiScale,
  frameYOffset = 0,
  forceDepth = false,
}: LockScreenProps) {
  const s = uiScale ?? 1;
  // px：把写死的尺寸按缩放比换算（保留一位小数）。
  const px = (v: number) => Math.round(v * s * 10) / 10;
  return (
    <div
      data-lock-screen
      className={`absolute rounded-[48px] inset-0 flex flex-col justify-between text-white pointer-events-none ${isDragging ? '' : 'transition-transform duration-150 ease-out'
        }`}
      style={{
        background: isDragging ? 'linear-gradient(to top, #fafafa4f 0%, transparent 10%)' : '',
        transform: `translateY(${homeBarTranslateY}px)`,
      }}
    >
      <TopBar showTopBar={showTopBar} showCarrier uiScale={s} />

      <LockScreenClock homeBarTranslateY={homeBarTranslateY} uiScale={s} frameYOffset={frameYOffset} forceDepth={forceDepth} />

      <div
        data-lock-buttons
        className="flex justify-between items-end pointer-events-auto transition-opacity duration-800 ease-out"
        style={{ opacity: showButtons ? 1 : 0, paddingLeft: px(48), paddingRight: px(48), paddingBottom: px(32) }}
      >
        <button
          data-lock-flashlight
          className="rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center active:scale-95 transition-transform"
          style={{ width: px(56), height: px(56) }}
        >
          <Flashlight size={px(24)} />
        </button>

        <button
          data-lock-camera
          className="rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center active:scale-95 transition-transform"
          style={{ width: px(56), height: px(56) }}
        >
          <Camera size={px(24)} />
        </button>
      </div>

      {showBottomBar &&
        <div className="absolute w-full bottom-0 left-0 flex flex-col items-center pointer-events-auto cursor-grab active:cursor-grabbing select-none touch-none"
          style={{ padding: px(20), gap: px(8) }}
          onMouseDown={onHomeBarMouseDown}
          onTouchStart={onHomeBarTouchStart}
        >
          <div
            data-lock-homebar
            className="rounded-full bg-white/75"
            style={{ width: px(120), height: px(6) }}
          />
        </div>}
    </div>
  );
}

export const TopBar = ({
  showTopBar,
  showCarrier = false,
  uiScale,
}: {
  showTopBar: boolean;
  showCarrier?: boolean;
  uiScale?: number;
}) => {
  const { minutes, displayHours } = getTime();
  const s = uiScale ?? 1;
  const px = (v: number) => Math.round(v * s * 10) / 10;
  return (
    <div
      data-lock-topbar
      className="flex w-full justify-between items-center font-semibold transition-opacity duration-800 ease-out"
      style={{ opacity: showTopBar ? 1 : 0, height: px(35), paddingLeft: px(28), paddingRight: px(28), paddingTop: px(16), fontSize: px(14) }}
    >
      <div className="font-semibold tracking-tight">
        {showCarrier ? 'CAPG' : `${displayHours}:${minutes}`}
      </div>
      <div className="flex items-center" style={{ gap: px(6) }}>
        <div className="flex items-end" style={{ gap: px(2) }}>
          <div className="bg-white rounded-sm" style={{ width: px(3), height: px(4) }} />
          <div className="bg-white rounded-sm" style={{ width: px(3), height: px(6) }} />
          <div className="bg-white rounded-sm" style={{ width: px(3), height: px(8) }} />
          <div className="bg-white rounded-sm" style={{ width: px(3), height: px(10) }} />
        </div>
        <svg style={{ width: px(16), height: px(16) }} fill="white" viewBox="0 0 24 24">
          <path d="M1 9l2 2c4.97-4.97 13.03-4.97 18 0l2-2C16.93 2.93 7.08 2.93 1 9zm8 8l3 3 3-3c-1.65-1.66-4.34-1.66-6 0zm-4-4l2 2c2.76-2.76 7.24-2.76 10 0l2-2C15.14 9.14 8.87 9.14 5 13z" />
        </svg>
        <div className="flex items-center justify-center bg-white rounded-sm relative" style={{ width: px(24), height: px(13) }}>
          <div className="absolute bg-white rounded-r-sm" style={{ right: px(-2), top: px(4), width: px(2), height: px(5) }} />
          <span className="text-gray-400" style={{ fontSize: px(10) }}>100</span>
        </div>
      </div>
    </div>
  )
}


// 液态玻璃字：三层叠出来的玻璃质感——
// 底层微微错位 + 模糊，是折射透出的壁纸光；中层玻璃渐变裁到字形上
// （上沿亮、中间半透透出壁纸、下沿回光），带一圈细高光描边和内阴影感；
// 顶层只亮上半截的镜面高光。颜色/粗细走用户可调值，透明度/拉长/位置在外层管。
function GlassText({
  text,
  fontSize,
  lineHeight,
  fontWeight,
  color,
  letterSpacing,
  dataAttr,
  fontFamily,
  solid = false,
}: {
  text: string;
  fontSize: number;
  lineHeight: string;
  fontWeight: number;
  color: string;
  letterSpacing?: string;
  dataAttr: string;
  fontFamily?: string;
  /** 实线模式：纯色字不带玻璃渐变（照系统玻璃/实线切换） */
  solid?: boolean;
}) {
  const base: React.CSSProperties = {
    fontSize,
    lineHeight,
    fontWeight,
    letterSpacing,
    fontFamily,
    whiteSpace: "nowrap",
  };
  if (solid) {
    return (
      <div {...{ [dataAttr]: true }} className="relative" style={{ ...base, color, filter: "drop-shadow(0 2px 10px rgba(0,0,0,0.3))" }}>
        {text}
      </div>
    );
  }
  return (
    <div {...{ [dataAttr]: true }} className="relative" style={base}>
      {/* 折射暗边：往下错位一点的暗色字影，玻璃压在壁纸上的厚度感 */}
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          ...base,
          color: "rgba(10,16,28,0.38)",
          transform: "translate(0px, 3px)",
          filter: "blur(2px)",
        }}
      >
        {text}
      </span>
      {/* 玻璃字身：低不透明银白渐变裁字，透出壁纸（太实就是纯白字） */}
      <span
        className="relative"
        style={{
          ...base,
          backgroundImage: glassTextGradient(color),
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          // WKWebView 里渐变裁字必须同时给 -webkit-text-fill-color: transparent，
          // 只给 color: transparent 字身渐变不生效、看着就是普通白字（真机实测）。
          WebkitTextFillColor: "transparent",
          filter: "drop-shadow(0 2px 10px rgba(0,0,0,0.28))",
        }}
      >
        {text}
      </span>
      {/* 边缘高光描边：玻璃轮廓那圈亮边，系统玻璃字最认这一圈 */}
      <span
        aria-hidden
        className="absolute inset-0 pointer-events-none"
        style={{
          ...base,
          color: "transparent",
          WebkitTextFillColor: "transparent",
          WebkitTextStroke: `${Math.max(1, fontSize * 0.013)}px rgba(255,255,255,0.92)`,
        }}
      >
        {text}
      </span>
      {/* 镜面高光：只亮上沿 */}
      <span
        aria-hidden
        className="absolute inset-0 pointer-events-none"
        style={{
          ...base,
          backgroundImage: glassHighlightGradient(),
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          WebkitTextFillColor: "transparent",
          mixBlendMode: "screen",
        }}
      >
        {text}
      </span>
      {/* 底部回光：只亮下沿 */}
      <span
        aria-hidden
        className="absolute inset-0 pointer-events-none"
        style={{
          ...base,
          backgroundImage: glassBottomGradient(),
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          WebkitTextFillColor: "transparent",
          mixBlendMode: "screen",
        }}
      >
        {text}
      </span>
    </div>
  );
}

export const LockScreenClock = ({ homeBarTranslateY, uiScale, frameYOffset = 0, forceDepth = false }: { homeBarTranslateY: number; uiScale?: number; frameYOffset?: number; forceDepth?: boolean }) => {
  const { minutes, displayHours, now } = getTime();
  const [storedDepth] = useLocalStorage<boolean>("caplay_preview_clock_depth", true);
  const clockDepthEffect = forceDepth || storedDepth;
  // 查看器里可调的时钟：只调上下位置（px），存在本地，下次打开还记得。
  // 大小（放大）已去掉，时钟永远是正常大小。
  const [clockYOffset] = useLocalStorage<number>("caplay_viewer_clock_y", 0);
  // 时钟自定义（和手机锁屏一样）：颜色、粗细（形状）、透明度、拉长拉短。
  const [clockColor] = useLocalStorage<string>("caplay_viewer_clock_color", "#ffffff");
  const [clockWeight] = useLocalStorage<number>("caplay_viewer_clock_weight", 700);
  const [clockOpacity] = useLocalStorage<number>("caplay_viewer_clock_opacity", 1);
  // 拉长拉短：只拉竖向，位置不动（从顶部往下伸，原位置不变）。
  const [clockStretch, setClockStretch] = useLocalStorage<number>("caplay_viewer_clock_stretch", 1);
  const [clockStyleId] = useLocalStorage<string>("caplay_viewer_clock_style", "rounded");
  const [clockMode] = useLocalStorage<string>("caplay_viewer_clock_mode", "glass");
  const clockFont = clockStyleById(clockStyleId || "rounded").fontFamily;
  // 调时钟面板开着时时钟底部出拖拽把手（照系统：拖把手上下拉只变高矮、宽不变、顶部不动）。
  const [panelOpen, setPanelOpen] = React.useState(false);
  React.useEffect(() => {
    const onState = (e: Event) => setPanelOpen(!!(e as CustomEvent).detail?.open);
    window.addEventListener("caplay-clock-panel-state", onState);
    return () => window.removeEventListener("caplay-clock-panel-state", onState);
  }, []);
  const stretchDragRef = React.useRef<{ y: number; stretch: number } | null>(null);

  const s = uiScale ?? 1;
  const px = (v: number) => Math.round(v * s * 10) / 10;

  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const dayName = days[now.getDay()];
  const monthName = months[now.getMonth()];
  const date = now.getDate();

  // 深景开着时时钟走 portal，进画布坐标系的 #lock-screen-clock：
  // 那里顶上是写死的 pt-35（画布坐标），时钟本来在画布顶 + 35 + 间距；
  // 预览框在画布里是裁过的（横屏上下各裁 frameYOffset），不补这一段，
  // 横屏下时钟全在框外、看不见。补 frameYOffset - 35*(1-s) 后，
  // 时钟落的位置跟不走 portal 时一样（框顶 + 顶栏 + 间距）；竖屏 s≈1，基本不动。
  const lockScreenEl = clockDepthEffect && typeof document !== 'undefined'
    ? document.getElementById('lock-screen-clock')
    : null;
  const portalOffset = lockScreenEl ? frameYOffset - 35 * (1 - s) : 0;

  const clockContent = (
    <div
      data-lock-clock-tap
      className="relative flex-1 flex flex-col items-center pointer-events-auto cursor-pointer"
      onPointerDown={(e) => { (e.currentTarget as any)._tapY = e.clientY; (e.currentTarget as any)._tapX = e.clientX; }}
      onPointerUp={(e) => {
        const dy = Math.abs(e.clientY - ((e.currentTarget as any)._tapY ?? e.clientY));
        const dx = Math.abs(e.clientX - ((e.currentTarget as any)._tapX ?? e.clientX));
        // 点时钟（没滑动）打开系统式调时钟面板；上滑解锁的滑动不触发。
        if (dy < 8 && dx < 8) window.dispatchEvent(new CustomEvent("caplay-open-clock-panel"));
      }}
      style={{
        marginTop: px(56),
        // 用户自己调的上下位置（px）也按比缩，竖屏≈1 不变、横屏相对位置不变；
        // 拖动偏移 homeBarTranslateY 是框内实时距离，不缩。
        // 拉长只作用在时钟数字上（下面单独 scaleY），日期固定不动，照系统。
        transform: `translateY(${(clockDepthEffect ? homeBarTranslateY : 0) + (clockYOffset || 0) * s + portalOffset}px)`,
        color: clockColor || "#ffffff",
        opacity: clockOpacity ?? 1,
      }}
    >
      <GlassText
        dataAttr="data-lock-date"
        text={clockDateString(now)}
        fontSize={px(17)}
        lineHeight={`${px(24)}px`}
        fontWeight={500}
        color={clockColor || "#ffffff"}
        letterSpacing="0.02em"
        fontFamily={clockFont}
        solid={clockMode === "solid"}
      />
      {/* 时钟数字：字号照系统占满屏宽，拉长只竖向拉字形、宽不变、顶不动。
          外层高度按拉长后的实际高度占位，把手和选中框跟着走。 */}
      <div
        className="relative"
        style={{
          height: px(112) * (clockStretch || 1),
          ...(panelOpen ? { outline: "2px solid rgba(255,255,255,0.75)", outlineOffset: px(10), borderRadius: px(18) } : {}),
        }}
      >
        <div style={{ transform: `scaleY(${clockStretch || 1})`, transformOrigin: "top center" }}>
          <GlassText
            dataAttr="data-lock-clock"
            text={`${displayHours}:${minutes}`}
            fontSize={px(136)}
            lineHeight={`${px(112)}px`}
            fontWeight={clockWeight || 700}
            color={clockColor || "#ffffff"}
            letterSpacing="-0.03em"
            fontFamily={clockFont}
            solid={clockMode === "solid"}
          />
        </div>
      </div>
      {panelOpen && (
        <div
          data-clock-stretch-handle
          className="pointer-events-auto touch-none cursor-ns-resize absolute flex items-center justify-center rounded-full bg-white shadow-[0_1px_8px_rgba(0,0,0,0.5)]"
          style={{ width: px(30), height: px(30), right: px(-6), top: px(24) + px(112) * (clockStretch || 1) - px(15) }}
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            stretchDragRef.current = { y: e.clientY, stretch: clockStretch || 1 };
          }}
          onPointerMove={(e) => {
            const d = stretchDragRef.current;
            if (!d) return;
            const next = Math.min(3.2, Math.max(0.7, d.stretch + (e.clientY - d.y) / (112 * s)));
            setClockStretch(Math.round(next * 100) / 100);
          }}
          onPointerUp={() => { stretchDragRef.current = null; }}
          onPointerCancel={() => { stretchDragRef.current = null; }}
        >
          <span style={{ width: px(12), height: px(12), borderRight: `${Math.max(2, px(3))}px solid #333`, borderBottom: `${Math.max(2, px(3))}px solid #333`, transform: "rotate(0deg) translate(-2px,-2px)" }} />
        </div>
      )}
    </div>
  );

  if (lockScreenEl) {
    return createPortal(clockContent, lockScreenEl);
  }

  return clockContent;
};
