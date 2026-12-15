"use client";

import React, { useEffect, useRef, useState } from "react";
import { getAnchor } from "@/components/editor/canvas-preview/utils/coordinates";
import { blendModes } from "@/lib/blending";
import type { AnyLayer } from "@/lib/ca/types";
import type { CAProject } from "@/lib/storage";

// Shared wallpaper thumbnail: renders a project's layers scaled into a box.
// Used by the projects gallery and by the wallpaper viewer (/viewer).
// (Extracted from app/projects/page.tsx so both pages share one renderer.)
export const ProjectThumb = React.memo(function ProjectThumb({
  doc,
  width,
  height,
  background,
  freeze = false,
}: {
  doc?: { meta: Pick<CAProject, 'width'|'height'|'background'>; layers: AnyLayer[] },
  width: number,
  height: number,
  background: string,
  freeze?: boolean,
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrapSize, setWrapSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (freeze) return;
      const r = el.getBoundingClientRect();
      setWrapSize((prev) => {
        const nw = Math.round(r.width);
        const nh = Math.round(r.height);
        if (prev.w === nw && prev.h === nh) return prev;
        return { w: nw, h: nh };
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [freeze]);
  const w = (doc?.meta.width ?? width ?? 390);
  const h = (doc?.meta.height ?? height ?? 844);
  const s = wrapSize.w > 0 && wrapSize.h > 0 ? Math.min(wrapSize.w / w, wrapSize.h / h) : 1;
  const ox = (wrapSize.w - w * s) / 2;
  const oy = (wrapSize.h - h * s) / 2;

  const computeCssLT = (l: AnyLayer, containerH: number, useYUp: boolean) => {
    const a = getAnchor(l);
    const left = (l.position.x) - a.x * l.size.w;
    const top = useYUp ? (containerH - (l.position.y + (1 - a.y) * l.size.h)) : (l.position.y - a.y * l.size.h);
    return { left, top, a };
  };
  const renderChildren = (l: AnyLayer, containerH: number = h, useYUp: boolean = true, parentPath: string = ''): React.ReactNode => {
    if (!Array.isArray(l.children)) return null;
    return l.children.map((c: AnyLayer, idx: number) => {
      const childPath = `${parentPath}-child-${idx}`;
      return (
        <React.Fragment key={`${(c as any).id ?? 'child'}-${childPath}`}>
          {renderLayer(c, containerH, useYUp, childPath)}
        </React.Fragment>
      );
    });
  };
  const renderLayer = (l: AnyLayer, containerH: number = h, useYUp: boolean = true, layerPath: string = ''): React.ReactNode => {
    const { left, top, a } = computeCssLT(l, containerH, useYUp);
    const common: React.CSSProperties = {
      position: 'absolute',
      left,
      top,
      width: l.size.w,
      height: l.size.h,
      transform: `rotateX(${-((l as any).rotationX ?? 0)}deg) rotateY(${-((l as any).rotationY ?? 0)}deg) rotate(${-((l as any).rotation ?? 0)}deg)`,
      transformOrigin: `${a.x * 100}% ${a.y * 100}%`,
      opacity: (l as any).opacity ?? 1,
      display: (l as any).visible === false ? 'none' as any : undefined,
      backfaceVisibility: 'hidden',
      transformStyle: 'preserve-3d',
    };
    const blendCss = blendModes[(l as any).blendMode || 'normalBlendMode']?.css;
    if (blendCss) {
      common.mixBlendMode = blendCss;
    }
    if (Array.isArray((l as any).filters)) {
      const filterParts: string[] = [];
      for (const filter of (l as any).filters as Array<{ type: string; value: number; enabled?: boolean }>) {
        if (filter?.enabled === false) continue;
        if (filter.type === 'gaussianBlur') {
          filterParts.push(`blur(${filter.value}px)`);
        } else if (filter.type === 'colorContrast') {
          filterParts.push(`contrast(${filter.value})`);
        } else if (filter.type === 'colorHueRotate') {
          filterParts.push(`hue-rotate(${filter.value}deg)`);
        } else if (filter.type === 'colorInvert') {
          filterParts.push('invert(100%)');
        } else if (filter.type === 'colorSaturate') {
          filterParts.push(`saturate(${filter.value})`);
        } else if (filter.type === 'CISepiaTone') {
          filterParts.push(`sepia(${filter.value})`);
        }
      }
      if (filterParts.length) {
        common.filter = filterParts.join(' ');
      }
    }
    if (l.type === 'text') {
      const t = l as any;
      return <div key={`${l.id}-${layerPath}`} style={{ ...common, color: t.color, fontSize: t.fontSize, textAlign: t.align ?? 'left' }}>
          {t.text}
          {renderChildren(l, l.size.h, useYUp, layerPath)}
        </div>;
    }
    if (l.type === 'image') {
      const im = l as any;
      return <img key={`${l.id}-${layerPath}`} src={im.src} alt={im.name} draggable={false} style={{ ...common, objectFit: 'fill' as const, maxWidth: 'none', maxHeight: 'none' }} />;
    }
    if (l.type === 'gradient') {
      const grad = l as any;
      const gradType = grad.gradientType || 'axial';
      const startX = (grad.startPoint?.x ?? 0) * 100;
      const startY = (grad.startPoint?.y ?? 0) * 100;
      const endX = (grad.endPoint?.x ?? 1) * 100;
      const endY = (grad.endPoint?.y ?? 1) * 100;
      
      const colors = (grad.colors || []).map((c: any) => {
        const opacity = c.opacity ?? 1;
        const hex = c.color || '#000000';
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${opacity})`;
      }).join(', ');
      
      let background = '';
      const isSamePoint = Math.abs(startX - endX) < 0.01 && Math.abs(startY - endY) < 0.01;
      
      if (isSamePoint) {
        const firstColor = (grad.colors || [])[0];
        if (firstColor) {
          const opacity = firstColor.opacity ?? 1;
          const hex = firstColor.color || '#000000';
          const r = parseInt(hex.slice(1, 3), 16);
          const g = parseInt(hex.slice(3, 5), 16);
          const b = parseInt(hex.slice(5, 7), 16);
          background = `rgba(${r}, ${g}, ${b}, ${opacity})`;
        }
      } else if (gradType === 'axial') {
        const dx = endX - startX;
        const dy = -(endY - startY);
        const angle = Math.atan2(dy, dx) * 180 / Math.PI + 90;
        background = `linear-gradient(${angle}deg, ${colors})`;
      } else if (gradType === 'radial') {
        background = `radial-gradient(circle at ${startX}% ${100 - startY}%, ${colors})`;
      } else if (gradType === 'conic') {
        const dx = endX - startX;
        const dy = -(endY - startY);
        const angle = Math.atan2(dy, dx) + Math.PI / 2;
        background = `conic-gradient(from ${angle}rad at ${startX}% ${100 - startY}%, ${colors})`;
      }
      
      return <div key={`${l.id}-${layerPath}`} style={{ ...common, background }}>
        {renderChildren(l, l.size.h, useYUp, layerPath)}
      </div>;
    }
    if (l.type === 'shape') {
      const s = l as any;
      const corner = (s.cornerRadius ?? s.radius) ?? 0;
      const borderRadius = s.shape === 'circle' ? 9999 : corner;
      const style: React.CSSProperties = { ...common, background: s.fill, borderRadius };
      if (s.borderColor && s.borderWidth) {
        style.border = `${Math.max(0, Math.round(s.borderWidth))}px solid ${s.borderColor}`;
      }
      if (s.backgroundColor) {
        style.backgroundColor = s.backgroundColor;
      }
      return <div key={`${l.id}-${layerPath}`} style={style}>
        {renderChildren(l, l.size.h, useYUp, layerPath)}
      </div>;
    }
    if (l.type === 'basic' || l.type === 'emitter' || l.type === 'transform') {
      const g = l as any;
      return (
        <div key={`${g.id}-${layerPath}`} style={{ ...common, background: g.backgroundColor }}>
          {renderChildren(l, l.size.h, useYUp, layerPath)}
        </div>
      );
    }
    return null;
  };

  return (
    <div ref={wrapRef} className="w-full h-full relative bg-background">
      <div
        className="absolute"
        style={{
          width: w,
          height: h,
          background: (doc?.meta.background ?? background ?? '#e5e7eb'),
          transform: `translate(${ox}px, ${oy}px) scale(${s})`,
          transformOrigin: 'top left',
          borderRadius: 4,
          boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.04)',
          overflow: 'hidden',
        }}
      >
        {((doc?.layers) || []).map((l, i) => {
          const rootPath = `root-${i}`;
          return (
            <React.Fragment key={`${(l as any).id ?? 'layer'}-${rootPath}`}>
              {renderLayer(l, h, true, rootPath)}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
});
