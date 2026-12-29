// 检查器「特效」区：列出已有特效（第一个是雨滴），点开关加到当前项目上；
// 每个特效下面锁屏、桌面、跟上滑进度各一个开关，互不干扰（锁屏 -> Locked/Sleep，
// 桌面 -> Unlock，默认两个都开；跟上滑进度开时动画跟着手指走、不自己循环，
// 导入的特效默认开）。再下面是「导入特效…」：导一个 .js 特效文件进来，当场进列表、
// 下次打开还在。特效注册表和人物变形是分开的两张表，特效文件只能进特效列表。
// 特效文件是当 JavaScript 在编辑器页面里跑的，只导信得过的文件。
"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "../../editor-context";
import { listEffectSchemes, type EffectScheme } from "@/lib/effects";
import { toast } from "@/hooks/use-toast";

export function EffectsSection() {
  const { doc, applyEffect, removeEffect, setEffectStates, effectRunning, effectStatus } = useEditor();
  const [schemes, setSchemes] = useState<EffectScheme[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSchemes(listEffectSchemes());
  }, []);

  const floating = doc?.docs.floating;
  const overrides = floating?.stateOverrides || {};
  const rootIdFor = (id: string) => `fx-${id}`;
  // 特效根可能被静止浮动外壳包着，整树找。
  const findInTree = (layers: any[] | undefined, id: string): any => {
    for (const l of layers || []) {
      if (l.id === id) return l;
      const hit = findInTree(l.children, id);
      if (hit) return hit;
    }
    return undefined;
  };
  const isApplied = (id: string) => !!findInTree(floating?.layers, rootIdFor(id));
  const progressOf = (id: string) => {
    const root: any = findInTree(floating?.layers, rootIdFor(id));
    return !!root && (root.fxProgress === true || (root.speed === 0 && root.timeOffset !== undefined));
  };
  // 没写覆盖就当开（特效加上时默认两个开关都开，一定写了覆盖；
// 读不到只当兜底）。
  const toggleOf = (id: string, state: string) => {
    // 基础态和 Light/Dark 分态都查，哪个有值认哪个（旧项目可能只写了一边）。
    for (const name of [state, `${state} Light`, `${state} Dark`]) {
      const o = (overrides[name] || []).find((x) => x.targetId === rootIdFor(id) && x.keyPath === "opacity");
      if (o) return Number(o.value) !== 0;
    }
    return true;
  };

  const onImportFile = async (f: File) => {
    const { importEffectFile } = await import("@/lib/effects");
    const r = await importEffectFile(f);
    if (r.ok) {
      toast({ title: "特效已导入", description: `${r.scheme.label} 已进特效列表，下次打开还在。` });
      setSchemes(listEffectSchemes());
    } else {
      toast({ title: "特效导不进来", description: r.error });
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        桌面循环层：飘雪、粒子、呼吸光、光环，锁屏和桌面都动，休眠时自动隐藏。视频导入会自动抽帧转图层循环，这里是另外加的环境动效。
      </p>
      {schemes.map((s) => {
        const applied = isApplied(s.id);
        const lockedOn = toggleOf(s.id, "Locked");
        const homeOn = toggleOf(s.id, "Unlock");
        const progressOn = progressOf(s.id);
        return (
          <div key={s.id} className="space-y-2 rounded-md border p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">{s.label}</div>
                <div className="text-xs text-muted-foreground">{s.description}</div>
              </div>
              <Switch
                checked={applied}
                disabled={effectRunning}
                aria-label={`特效-${s.id}`}
                onCheckedChange={(checked) => {
                  if (checked) void applyEffect(s.id, { locked: true, home: true });
                  else removeEffect(s.id);
                }}
              />
            </div>
            {applied && (
              <div className="space-y-1.5 border-t pt-2">
                <div className="flex items-center justify-between">
                  <Label>锁屏</Label>
                  <Switch
                    checked={lockedOn}
                    disabled={effectRunning}
                    aria-label={`特效-${s.id}-锁屏`}
                    onCheckedChange={(checked) => setEffectStates(s.id, { locked: checked, home: homeOn, progress: progressOn })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label>桌面</Label>
                  <Switch
                    checked={homeOn}
                    disabled={effectRunning}
                    aria-label={`特效-${s.id}-桌面`}
                    onCheckedChange={(checked) => setEffectStates(s.id, { locked: lockedOn, home: checked, progress: progressOn })}
                  />
                </div>
                {s.desktopLoop && (
                  <p className="text-xs text-muted-foreground">休眠时隐藏，不用管。</p>
                )}
                <div className="flex items-center justify-between">
                  <Label>跟上滑进度</Label>
                  <Switch
                    checked={progressOn}
                    disabled={effectRunning}
                    aria-label={`特效-${s.id}-跟上滑进度`}
                    onCheckedChange={(checked) => setEffectStates(s.id, { locked: lockedOn, home: homeOn, progress: checked })}
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full text-destructive hover:text-destructive"
                  disabled={effectRunning}
                  onClick={() => removeEffect(s.id)}
                >
                  删除特效
                </Button>
              </div>
            )}
          </div>
        );
      })}
      <input
        ref={fileRef}
        type="file"
        accept=".js,text/javascript"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          await onImportFile(f);
        }}
      />
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        disabled={effectRunning}
        onClick={() => fileRef.current?.click()}
      >
        导入特效…
      </Button>
      {effectStatus && <p className="text-xs text-muted-foreground animate-pulse">{effectStatus}</p>}
    </div>
  );
}
