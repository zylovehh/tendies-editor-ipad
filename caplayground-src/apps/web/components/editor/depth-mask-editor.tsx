"use client";
// 深景手动指定区域：生成深景之后点「深景」→「涂抹指定」进这里。
// 蓝色涂/圈 = 去时钟后边（中景），绿色 = 盖时钟（近景），没涂的地方
// 照旧自动切，只挪涂的那块、整体不重切。坐标存归一化（相对切层原图），
// 显示时按图层放大 1.19 倍换算，涂的位置和装机看到的位置对齐。
//
// 显示只露整张图的上边一半（时钟就在上半截，下边不用涂）：
// 盒子高 = 画布高的一半，图在盒里铺满两倍高、只露上半。
// 竖屏这样图不占满屏、下边按钮不被遮；时钟按真机比例压在图上
// （日期顶距屏顶 60/844、数字字号 114/390 屏宽，照 LockScreen），
// 涂哪块盖不盖时钟一眼对得上。整页走 portal 挂到 body 最外层：
// 左栏玻璃框的 backdrop-filter 会把 fixed 困在左栏里（横屏挤在左边
// 一小条）。横屏时涂抹页贴在图层/状态栏右边（量左栏右沿定位，
// 检查器原位不动、不缩不挪）；竖屏全屏居中。没开涂抹时什么都不变。
// 涂抹页左边有一条箭头按钮跟图层/状态栏融合在一起：跟栏同一块
// 玻璃材质、整条跟栏同高、左沿无缝接上（往栏里压 1px 藏接缝，
// 不压栏里内容），就像栏自己长出来一截，涂抹页在按钮右边。点一
// 下整页缩回去、只剩这截贴在状态栏边上（画布露出来能点），再点
// 展开回来；缩回不卸载，涂好的笔迹/工具/滑杆都保留。
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DepthMask, DepthMaskStroke } from "@/lib/depth-scene";

const ZOOM = 1.19;
// 原图坐标 <-> 整屏视图坐标（图层放大 1.19 居中，装机看到的画面）
const toImg = (u: number) => 0.5 + (u - 0.5) / ZOOM;
const toView = (u: number) => 0.5 + (u - 0.5) * ZOOM;
// 显示盒只露上半屏：盒内纵坐标 = 整屏纵坐标的两倍
const yToBox = (yImg: number) => toView(yImg) * 2;
const yFromBox = (vBox: number) => toImg(vBox / 2);

export function DepthMaskEditor({ imageUrl, aspect, initial, onApply, onClose }: {
  imageUrl: string;
  aspect: number; // 画布宽/高
  initial?: DepthMask;
  onApply: (mask: DepthMask) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"behind" | "front">("behind");
  const [tool, setTool] = useState<"brush" | "lasso" | "erase">("brush");
  const [brush, setBrush] = useState(0.06); // 半径，相对图宽（视图坐标）
  const [feather, setFeather] = useState(initial?.feather ?? 18);
  const [strokes, setStrokes] = useState<DepthMaskStroke[]>(initial?.strokes ?? []);
  const [draft, setDraft] = useState<Array<[number, number]> | null>(null);
  const [mounted, setMounted] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // 横屏锚点：图层/状态栏右沿 + 检查器左沿之间那块画布区域
  const [anchor, setAnchor] = useState<{ left: number; top: number; height: number; width: number } | null>(null);
  const [resizeTick, setResizeTick] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => { setMounted(true); }, []);
  // 只在涂抹打开且展开时给 body 打标记：横屏画布预览按钮靠右别被涂抹页遮；
  // 缩回/关掉标记清掉、按钮回原位、画布能点；检查器不改。
  useEffect(() => {
    if (collapsed) {
      delete document.body.dataset.depthPainting;
      window.dispatchEvent(new CustomEvent("caplay:depth-painting", { detail: false }));
      return;
    }
    document.body.dataset.depthPainting = "true";
    window.dispatchEvent(new CustomEvent("caplay:depth-painting", { detail: true }));
    return () => {
      delete document.body.dataset.depthPainting;
      window.dispatchEvent(new CustomEvent("caplay:depth-painting", { detail: false }));
    };
  }, [collapsed]);
  // 横竖屏切换/窗口变化时重画涂抹层，免得笔迹拉伸错位；顺带重测锚点
  useEffect(() => {
    const measure = () => {
      if (window.innerWidth <= window.innerHeight || window.innerWidth < 600) { setAnchor(null); return; }
      const pane = document.querySelector("[data-layers-pane]");
      if (!pane) { setAnchor(null); return; }
      const r = pane.getBoundingClientRect();
      const insp = document.querySelector("[data-inspector-pane]")?.getBoundingClientRect();
      // 状态栏右沿外边留一条 32px 给箭头按钮吸附（左沿齐边不压
      // 状态栏），涂抹页从按钮右边开始
      const left = r.right + 32;
      // 涂抹页向右延伸到检查器右沿：图在左撑满高，按钮一列在最右
      // 占检查器位置，图才够大；关掉/缩回检查器原样恢复。
      const rightBound = insp ? insp.right : window.innerWidth - 16;
      if (rightBound - left < 220) { setAnchor(null); return; }
      setAnchor({ left, top: r.top, height: r.height, width: rightBound - left });
    };
    measure();
    const onResize = () => { setResizeTick((t) => t + 1); measure(); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [mounted]);

  // 重画已涂区域 + 正在画的这一笔（下半截的旧笔迹画在盒外、被裁掉，
  // 数据保留不动，应用时照旧生效）
  useEffect(() => {
    const c = canvasRef.current, box = boxRef.current;
    if (!c || !box) return;
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    const draw = (st: DepthMaskStroke, pts: Array<[number, number]>) => {
      const col = st.mode === "front" ? "rgba(34,197,94,0.45)" : "rgba(59,130,246,0.45)";
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      if (st.tool === "lasso") {
        ctx.beginPath();
        pts.forEach(([x, y], i) => i ? ctx.lineTo(toView(x) * r.width, yToBox(y) * r.height)
          : ctx.moveTo(toView(x) * r.width, yToBox(y) * r.height));
        ctx.closePath(); ctx.fill();
        ctx.setLineDash([6, 4]); ctx.strokeStyle = st.mode === "front" ? "#22c55e" : "#3b82f6";
        ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.lineWidth = Math.max(4, st.radius * 2 * ZOOM * r.width);
        ctx.beginPath();
        pts.forEach(([x, y], i) => i ? ctx.lineTo(toView(x) * r.width, yToBox(y) * r.height)
          : ctx.moveTo(toView(x) * r.width, yToBox(y) * r.height));
        if (pts.length === 1) ctx.lineTo(toView(pts[0][0]) * r.width + 0.1, yToBox(pts[0][1]) * r.height);
        ctx.stroke();
      }
    };
    for (const st of strokes) draw(st, st.points);
    if (draft?.length) {
      draw({ mode, tool: tool === "erase" ? "brush" : tool, points: draft, radius: brush / ZOOM }, draft);
    }
  }, [strokes, draft, mode, tool, brush, mounted, resizeTick, collapsed]);

  const posOf = (e: React.PointerEvent): [number, number] => {
    const r = boxRef.current!.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    return [toImg(u), yFromBox(v)];
  };
  const eraseAt = (p: [number, number]) => {
    // 距离换到视图宽单位：横向 dx*ZOOM，纵向 dy*ZOOM/aspect（高宽比）
    setStrokes((prev) => prev.filter((st) => !st.points.some(([x, y]) =>
      Math.hypot((x - p[0]) * ZOOM, ((y - p[1]) * ZOOM) / aspect) < brush)));
  };
  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = posOf(e);
    if (tool === "erase") { eraseAt(p); setDraft([p]); return; }
    setDraft([p]);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!draft) return;
    const p = posOf(e);
    if (tool === "erase") { eraseAt(p); setDraft([p]); return; }
    const last = draft[draft.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.004) return;
    setDraft([...draft, p]);
  };
  const onUp = () => {
    if (draft?.length && tool !== "erase") {
      setStrokes((prev) => [...prev, { mode, tool, points: draft, radius: brush / ZOOM }]);
    }
    setDraft(null);
  };

  const now = new Date();
  const clock = `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`;
  const dateLine = `${now.getMonth() + 1}月${now.getDate()}日周${"日一二三四五六"[now.getDay()]}`;
  const seg = (active: boolean) =>
    `${anchor && anchor.height < 520 ? "h-9 px-2 text-[12px]" : "h-10 px-4 text-[13px] font-medium"} rounded-lg shrink-0 ${active ? "bg-white text-black" : "bg-white/15 text-white"}`;
  // 盒子宽高比 = 画布宽 / (画布高/2)；整列宽度同时受屏高约束：
  // 横屏矮屏时按高度缩宽，图和下边按钮整块落在屏中间、不溢出。
  const boxAspect = aspect * 2;
  // 手机横屏矮屏：收紧上下控件、说明字藏起来，图尽量大
  const compact = !!anchor && anchor.height < 520;
  // 矮屏控件占满卡宽，图单独按高度缩宽居中，不然按钮挤出卡外
  // 横屏：图在左撑满高，按钮在右一列贴向检查器，图比上下排大一截
  const colWidth = anchor ? anchor.width - 20 : undefined;
  const boxWidth = anchor
    ? Math.max(110, Math.min(anchor.width - 212, (anchor.height - 24) * boxAspect))
    : undefined;

  // 箭头跟图层/状态栏融合：横屏整条跟栏同高、同玻璃材质，左沿往
  // 栏里压 1px 藏接缝（anchor.left 是涂抹页左沿，按钮宽 33 正好
  // 从栏右沿-1 铺到涂抹页左沿），展开/缩回都在原地；竖屏贴屏幕
  // 左沿齐边。缩回时整页往左滑出并隐藏（不卸载）。
  const arrowLeft = anchor ? anchor.left - 33 : 0;
  const page = (
    <>
    <div data-depth-mask-panel data-collapsed={collapsed || undefined}
      aria-hidden={collapsed || undefined}
      className={anchor
        ? "fixed z-[100] flex items-start justify-center overflow-hidden rounded-[24px] border border-white/10"
        : "fixed inset-0 z-[100] flex items-center justify-center overflow-hidden"}
      style={{
        // 跟整体界面同一套四色渐变：深蓝/暗紫/橙黄/暗绿（globals.css .dark body）
        background:
          "radial-gradient(ellipse 68% 56% at 4% 2%, rgba(37,78,205,.72) 0%, rgba(23,48,120,.3) 52%, transparent 76%)," +
          "radial-gradient(ellipse 62% 54% at 98% 6%, rgba(107,33,168,.66) 0%, rgba(67,25,110,.28) 52%, transparent 76%)," +
          "radial-gradient(ellipse 60% 50% at 97% 98%, rgba(234,138,12,.48) 0%, rgba(146,64,14,.22) 52%, transparent 76%)," +
          "radial-gradient(ellipse 64% 52% at 3% 99%, rgba(22,101,52,.62) 0%, rgba(13,64,38,.27) 52%, transparent 76%)," +
          "linear-gradient(150deg, #0a1122 0%, #070a12 48%, #120b1e 100%)",
        ...(anchor ? {
          left: anchor.left, top: anchor.top, height: anchor.height, width: anchor.width,
          padding: compact ? 8 : 12,
        } : {
          paddingTop: "max(12px, env(safe-area-inset-top))",
          paddingBottom: "max(12px, env(safe-area-inset-bottom))",
          paddingLeft: "max(12px, env(safe-area-inset-left))",
          paddingRight: "max(12px, env(safe-area-inset-right))",
        }),
        transform: collapsed ? "translateX(-28px)" : "translateX(0)",
        opacity: collapsed ? 0 : 1,
        visibility: collapsed ? "hidden" : "visible",
        pointerEvents: collapsed ? "none" : "auto",
        transition: "transform .25s ease, opacity .25s ease, visibility .25s",
      }}>
      <div className={anchor ? "grid max-h-full h-full gap-x-3 gap-y-2" : "flex flex-col max-h-full gap-2"}
        style={{ width: colWidth ?? `min(680px, 100%, calc((100dvh - 176px) * ${boxAspect}))`,
          ...(anchor ? { gridTemplateColumns: "1fr 172px", gridTemplateRows: "auto auto 1fr auto" } : {}) }}>
        {!compact && (
        <div className="w-full flex items-center justify-between text-white shrink-0" style={anchor ? { gridColumn: 2, gridRow: 1 } : undefined}>
          <div className="text-[15px] font-semibold">涂抹指定深景区域</div>
          <Button size="sm" variant="ghost" className="text-white h-9 px-3 text-[13px]" onClick={onClose}>取消</Button>
        </div>
        )}
        <div className={anchor ? "w-full flex flex-col gap-2 shrink-0 [&>button]:w-full" : "w-full flex gap-1.5 flex-wrap shrink-0"}
          style={anchor ? { gridColumn: 2, gridRow: 2 } : undefined}>
          <button className={seg(tool === "brush")} onClick={() => setTool("brush")}>涂抹</button>
          <button className={seg(tool === "lasso")} onClick={() => setTool("lasso")}>划线圈选</button>
          <button className={seg(tool === "erase")} onClick={() => setTool("erase")}>橡皮</button>
          {!anchor && <div className="flex-1" />}
          <button className={`${compact ? "h-9 px-2 text-[12px]" : "h-10 px-4 text-[13px] font-medium"} rounded-lg shrink-0 ${mode === "behind" ? "bg-blue-500 text-white" : "bg-white/15 text-white"}`}
            onClick={() => setMode("behind")}>时钟后</button>
          <button className={`${compact ? "h-9 px-2 text-[12px]" : "h-10 px-4 text-[13px] font-medium"} rounded-lg shrink-0 ${mode === "front" ? "bg-green-500 text-white" : "bg-white/15 text-white"}`}
            onClick={() => setMode("front")}>盖时钟</button>
        </div>
        <div ref={boxRef} className="relative rounded-[28px] overflow-hidden touch-none select-none shrink-0 mx-auto self-center"
          style={{ aspectRatio: String(boxAspect), containerType: "inline-size", width: boxWidth ?? "100%",
            ...(anchor ? { gridColumn: 1, gridRow: "1 / span 4" } : {}) }}>
          {/* 图铺满两倍高只露上半：放大中心落在盒底边中点，
              和整屏居中放大的换算严丝合缝（见 yToBox） */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt="" draggable={false}
            className="absolute left-0 top-0 w-full pointer-events-none"
            style={{ height: "200%", objectFit: "cover", transform: `scale(${ZOOM})` }} />
          {/* 时钟照真机比例：日期顶在屏高 60/844 处 = 盒高 14.2%，
              数字字号 114/390 屏宽；cqw 随盒宽缩放，横竖屏都对位 */}
          <div className="absolute inset-x-0 text-center text-white pointer-events-none"
            style={{ top: "14.2%", textShadow: "0 1px 12px rgba(0,0,0,.45)" }}>
            <div style={{ fontSize: "4.4cqw", lineHeight: 1.4, fontWeight: 600 }}>{dateLine}</div>
            <div style={{ fontSize: "29cqw", lineHeight: 0.82, fontWeight: 700, letterSpacing: "-0.03em" }}>{clock}</div>
          </div>
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full"
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        </div>
        <div className={`w-full text-white shrink-0 grid gap-x-4 gap-y-2 ${anchor ? "grid-cols-1 self-end" : "grid-cols-2"}`}
          style={anchor ? { gridColumn: 2, gridRow: 4 } : undefined}>
          <div className="flex items-center gap-2 text-[12px]">
            <span className="w-10 shrink-0">画笔</span>
            <input type="range" min={0.02} max={0.16} step={0.005} value={brush} className="flex-1 min-w-0"
              onChange={(e) => setBrush(Number(e.target.value))} />
          </div>
          <div className="flex items-center gap-2 text-[12px]">
            <span className="w-10 shrink-0">虚化</span>
            <input type="range" min={0} max={60} step={2} value={feather} className="flex-1 min-w-0"
              onChange={(e) => setFeather(Number(e.target.value))} />
            <span className="w-8 text-right shrink-0">{feather}</span>
          </div>
          <div className={`flex gap-2 pt-0.5 ${anchor ? "flex-wrap [&>button]:flex-1" : "col-span-2"}`}>
            {compact && <button className={seg(false)} onClick={onClose}>取消</button>}
            <button className={seg(false)} disabled={!strokes.length}
              onClick={() => setStrokes((p) => p.slice(0, -1))}>撤销</button>
            <button className={seg(false)} disabled={!strokes.length}
              onClick={() => setStrokes([])}>清空</button>
            <div className="flex-1" />
            <Button size="sm" className={`h-11 px-6 rounded-lg shrink-0 text-[14px] font-semibold ${anchor ? "w-full" : ""}`}
              onClick={() => onApply({ strokes, feather })}>应用深景</Button>
          </div>
        </div>
      </div>
    </div>
    <button type="button" data-depth-mask-toggle
      aria-expanded={!collapsed}
      aria-label={collapsed ? "展开涂抹预览" : "缩回涂抹预览"}
      title={collapsed ? "展开涂抹预览" : "缩回涂抹预览"}
      onClick={() => setCollapsed((c) => !c)}
      className={`fixed z-[101] flex w-[33px] flex-col items-center justify-center gap-2 rounded-l-none border-y-0 border-l-0 border-r border-white/50 text-neutral-800 dark:border-white/25 dark:text-white ${anchor ? "rounded-r-[18px]" : "h-36 rounded-r-[18px]"}`}
      style={{
        left: arrowLeft,
        top: anchor ? anchor.top : "50%",
        height: anchor ? anchor.height : undefined,
        transform: anchor ? undefined : "translateY(-50%)",
        // 跟图层/状态栏同一块玻璃（caplay-glass 的底色+模糊），无阴影、
        // 无左边框，接缝藏掉，看着是栏自己长出来的一截
        background: "rgba(255, 255, 255, 0.05)",
        backdropFilter: "blur(28px) saturate(1.8)",
        WebkitBackdropFilter: "blur(28px) saturate(1.8)",
        transition: "left .25s ease",
      }}>
      {collapsed ? <ChevronRight className="h-4 w-4 shrink-0" /> : <ChevronLeft className="h-4 w-4 shrink-0" />}
      <span className="text-[13px] font-medium leading-none tracking-[0.35em] [writing-mode:vertical-rl]">涂抹</span>
    </button>
    </>
  );
  if (!mounted) return null;
  return createPortal(page, document.body);
}
