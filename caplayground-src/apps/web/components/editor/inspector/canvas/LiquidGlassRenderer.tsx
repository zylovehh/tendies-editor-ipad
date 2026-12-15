import { CSSProperties, ReactNode, useEffect, useMemo, useState } from "react";
import {
  getDisplacementFilter,
  DisplacementOptions,
} from "../../liquid-glass/getDisplacementFilter";
import { getDisplacementMap } from "../../liquid-glass/getDisplacementMap";
import { isChromiumBrowser } from "@/lib/browser";

type LiquidGlassRendererProps = DisplacementOptions & {
  children?: ReactNode | undefined;
  debug?: boolean;
};

export default function LiquidGlassRenderer({
  height,
  width,
  depth = 8,
  radius,
  children,
  strength = 125,
  chromaticAberration = 0,
  debug = false,
}: LiquidGlassRendererProps) {

  // backdrop-filter: url() 只在 Chromium 里支持；Safari（iPad WKWebView）不支持，
  // 非 Chromium 下改走磨砂玻璃退路，起码看得见、能定位（折射扭曲效果没有）。
  // 默认按 Chromium 走，挂载后再按实际浏览器纠正，和图层面板的做法一致。
  const [isChromium, setIsChromium] = useState(true);
  useEffect(() => {
    setIsChromium(isChromiumBrowser());
  }, []);

  const filter = useMemo(() => getDisplacementFilter({
    height,
    width,
    radius,
    depth,
    strength,
    chromaticAberration,
  }), [height, width, radius, depth, strength, chromaticAberration]);
  const map = useMemo(() => getDisplacementMap({
    height,
    width,
    radius,
    depth,
  }), [height, width, radius, depth]);

  let style: CSSProperties = useMemo(() => {
    const base: CSSProperties = {
      height: `${height}px`,
      width: `${width}px`,
      borderRadius: `${radius}px`,
      boxShadow: "none",
    };
    if (isChromium) {
      return {
        ...base,
        backdropFilter: `url('${filter}')`,
        background: debug ? `url("${map}")` : "none",
      };
    }
    // Safari 退路：磨砂玻璃（blur + saturate + 半透明白底，和 .caplay-glass 同款）
    return {
      ...base,
      WebkitBackdropFilter: "blur(20px) saturate(1.8)",
      backdropFilter: "blur(20px) saturate(1.8)",
      background: debug ? `url("${map}")` : "rgba(255, 255, 255, 0.05)",
    };
  }, [filter, map, isChromium, debug, height, width, radius]);

  return (
    <div style={style}>
      {children}
    </div>
  );
};
