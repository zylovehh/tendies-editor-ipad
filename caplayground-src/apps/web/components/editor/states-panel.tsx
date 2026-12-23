"use client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ArrowRight, Eye, Settings } from "lucide-react";
import { useEditor } from "./editor-context";
import { useState, useMemo } from "react";
import { AnyLayer } from "@/lib/ca/types";
import { stateLabel } from "@/lib/editor/state-label";

export function StatesPanel({ bare = false }: { bare?: boolean }) {
  const { doc, setDoc, setActiveState } = useEditor();
  const gyroEnabled = doc?.meta.gyroEnabled ?? false;
  const key = doc?.activeCA ?? 'floating';
  const current = doc?.docs?.[key];
  const states = current?.states ?? [];
  const active = current?.activeState || '基础状态';
  const [viewAllOpen, setViewAllOpen] = useState(false);

  const allStates = useMemo(() => ['基础状态', ...states], [states]);
  
  const stateOverrides = current?.stateOverrides || {};

  const overridesByLayer = useMemo(() => {
    const result: Record<string, Record<string, Array<{ keyPath: string; value: string | number }>>> = {};
    
    Object.entries(stateOverrides).forEach(([stateName, overrides]) => {
      overrides.forEach(override => {
        if (!result[override.targetId]) {
          result[override.targetId] = {};
        }
        if (!result[override.targetId][stateName]) {
          result[override.targetId][stateName] = [];
        }
        result[override.targetId][stateName].push({
          keyPath: override.keyPath,
          value: override.value
        });
      });
    });
    
    return result;
  }, [stateOverrides]);

  const findLayerName = (layerId: string): string => {
    const findInLayers = (layers: AnyLayer[]): string | null => {
      for (const layer of layers) {
        if (layer.id === layerId) return layer.name || 'Unnamed Layer';
        if (layer.children?.length) {
          const found = findInLayers(layer.children);
          if (found) return found;
        }
      }
      return null;
    };
    return findInLayers(current?.layers || []) || 'Unknown Layer';
  };

  const split = current?.appearanceSplit ?? false;

  const onToggleSplit = (checked: boolean) => {
    if (!doc) return;
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const baseStates = ["Locked","Unlock","Sleep"] as const;
      const lightStates = ["Locked Light","Unlock Light","Sleep Light"] as const;
      const darkStates = ["Locked Dark","Unlock Dark","Sleep Dark"] as const;
      const nextStates = checked ? ([...lightStates, ...darkStates] as string[]) : ([...baseStates] as string[]);
      const curSO = cur.stateOverrides || {};
      let nextSO: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
      if (checked) {
        for (let i = 0; i < baseStates.length; i++) {
          const b = baseStates[i];
          const l = (lightStates[i] as string);
          const d = (darkStates[i] as string);
          const list = (curSO[b] || []).slice();
          nextSO[l] = curSO[l] || list;
          nextSO[d] = curSO[d] || list;
        }
      } else {
        const pick = (cur.appearanceMode === 'dark') ? 'Dark' : 'Light';
        for (let i = 0; i < baseStates.length; i++) {
          const b = baseStates[i];
          const v = `${b} ${pick}`;
          nextSO[b] = (curSO as any)[v] || curSO[b] || [];
        }
      }
      let nextActive = cur.activeState || '基础状态';
      if (checked && nextActive && nextActive !== '基础状态' && baseStates.includes(nextActive as any)) {
        const suffix = (cur.appearanceMode === 'dark') ? 'Dark' : 'Light';
        nextActive = `${nextActive} ${suffix}` as any;
      }
      if (!checked && nextActive && /\s(Light|Dark)$/.test(nextActive)) {
        nextActive = nextActive.replace(/\s(Light|Dark)$/,'') as any;
      }
      try {
        localStorage.setItem(`caplay_states_appearance_split_${prev.meta.id}_${key}`, checked ? '1' : '0');
      } catch {}
      const next = { ...cur, appearanceSplit: checked, states: nextStates, stateOverrides: nextSO, activeState: nextActive } as any;
      return { ...prev, docs: { ...prev.docs, [key]: next } } as any;
    });
  };

  

  const inner = (
    <>
      <div className="flex items-center justify-between px-2 pt-0 pb-0 border-b shrink-0 -mt-0.5">
        <div className="font-medium text-[11px] leading-4">状态</div>
        <div className="flex items-center gap-2">
          <Dialog open={viewAllOpen} onOpenChange={setViewAllOpen}>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm" className="h-5 px-1 text-[11px] leading-4">
                <Eye className="h-3 w-3 mr-0.5" />
                查看全部
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[80vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>状态切换总览</DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto space-y-6 pr-2">
              {/* 状态 Summary */}
              <div>
                <h3 className="text-sm font-semibold mb-2">可用状态</h3>
                <div className="flex flex-wrap gap-2">
                  {allStates.map(state => (
                    <Badge key={state} variant={state === active ? "default" : "secondary"}>
                      {stateLabel(state)}
                    </Badge>
                  ))}
                </div>
              </div>

              {/* 按图层的状态覆盖 */}
              {Object.keys(overridesByLayer).length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold mb-3">按图层的状态覆盖</h3>
                  <div className="space-y-4">
                    {Object.entries(overridesByLayer).map(([layerId, stateData]) => (
                      <div key={layerId} className="border rounded-lg p-3 bg-muted/30">
                        <div className="font-medium text-sm mb-2">{findLayerName(layerId)}</div>
                        <div className="space-y-2">
                          {Object.entries(stateData).map(([stateName, overrides]) => (
                            <div key={stateName} className="text-xs">
                              <Badge variant="outline" className="mb-1">{stateLabel(stateName)}</Badge>
                              <div className="ml-2 space-y-1">
                                {overrides.map((override, idx) => (
                                  <div key={idx} className="flex items-center gap-2 text-muted-foreground">
                                    <code className="text-xs bg-muted px-1 rounded">{override.keyPath}</code>
                                    <ArrowRight className="h-3 w-3" />
                                    <span className="font-mono">{override.value}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {Object.keys(overridesByLayer).length === 0 && (
                <div className="text-center text-muted-foreground py-8">
                  <p className="text-sm">暂未配置状态切换。</p>
                  <p className="text-xs mt-1">选择一个状态并修改图层属性来创建切换。</p>
                </div>
              )}
            </div>
            </DialogContent>
          </Dialog>
          {!gyroEnabled && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-5 w-5">
                  <Settings className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 p-2">
                <DropdownMenuLabel className="text-xs">状态设置</DropdownMenuLabel>
                <div className="space-y-1">
                  <div className="flex items-center justify-between py-1.5 px-1">
                    <span className="text-xs text-muted-foreground">每个状态的浅色/深色</span>
                    <Switch checked={split} onCheckedChange={onToggleSplit} />
                  </div>
                  <p className="text-[10px] text-muted-foreground px-1 pb-1">
                    每个状态设浅色/深色会让壁纸在 iOS 16 上无法使用
                  </p>
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden p-1 flex flex-col">
        <div className="text-sm caplay-glass-soft flex flex-col overflow-hidden flex-1 min-h-0">
          {/* 状态按钮紧凑一格：按钮都用同一套底色 + 描边（不再有的黑有的白），
              深色模式下按钮也有清楚的边，不会挤成一团分不清。
              选中只加深底色 + 加粗描边，看着是一套按钮。
              按钮多了整区能上下滑：网格是限高滚动区（flex-1 min-h-0 + overflow-y-auto），
              浅色/深色拆分出 7 个按钮、滑到底也能点到 Sleep Dark。 */}
          <div className="grid grid-cols-2 auto-rows-min gap-1 p-1 pt-0.5 overflow-y-auto overscroll-contain flex-1 min-h-0 content-start" style={{ touchAction: 'pan-y', WebkitOverflowScrolling: 'touch', alignContent: 'start' }}>
            {/* base state */}
            <button
              type="button"
              className={`text-center text-[11px] leading-4 px-1.5 py-0.5 rounded-md truncate select-none border ${active === '基础状态' ? 'bg-accent/60 border-accent/80 ring-1 ring-accent/60' : 'bg-muted/60 border-border/60 hover:bg-muted/80'}`}
              onClick={() => setActiveState('基础状态')}
            >
              基础状态
            </button>
            {states.map((s) => (
              <button
                key={s}
                type="button"
                className={`text-center text-[11px] leading-4 px-1.5 py-0.5 rounded-md truncate border ${active === s ? 'bg-accent/60 border-accent/80 ring-1 ring-accent/60' : 'bg-muted/60 border-border/60 hover:bg-muted/80'}`}
                onClick={() => setActiveState(s as any)}
              >
                {stateLabel(s)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
  if (bare) {
    return (
      <div className="h-full flex flex-col overflow-hidden" data-tour-id="states-panel">
        {inner}
      </div>
    );
  }
  return (
    <Card className="caplay-glass caplay-no-top-border caplay-no-right-border p-0 gap-0 h-full flex flex-col overflow-hidden" data-tour-id="states-panel">
      {inner}
    </Card>
  );
}
