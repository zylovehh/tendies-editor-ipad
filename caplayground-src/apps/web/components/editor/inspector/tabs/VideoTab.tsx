"use client";

import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InspectorTabProps } from "../types";
import { useEditor } from "../../editor-context";
import { SyncStateFrameMode } from "@/lib/ca/types";
import { useMemo } from "react";
import { buildSyncVideoChildren, syncVideoFrameZValues } from "@/lib/video-sync";

const {
  BEGINNING,
  END
} = SyncStateFrameMode;

const defaultSyncStateFrameMode = {
  Locked: BEGINNING,
  Unlock: END,
  Sleep: BEGINNING
}

export function VideoTab({
  selected,
  updateLayer,
}: Omit<InspectorTabProps, 'getBuf' | 'setBuf' | 'clearBuf' | 'round2' | 'fmt2' | 'fmt0' | 'updateLayerTransient' | 'selectedBase'>) {
  const { updateBatchSpecificStateOverride, convertVideoToFrameLayers } = useEditor();
  if (selected.type !== 'video') return null;

  const isSyncWithState = selected.syncWWithState;
  const syncStateFrameMode = selected.syncStateFrameMode

  const modeByState = {
    Locked: syncStateFrameMode?.Locked || defaultSyncStateFrameMode.Locked,
    Unlock: syncStateFrameMode?.Unlock || defaultSyncStateFrameMode.Unlock,
    Sleep: syncStateFrameMode?.Sleep || defaultSyncStateFrameMode.Sleep
  };

  const {
    targetIds,
    initialZValues,
    finalZValues
  } = useMemo(() => {
    const { initial, final } = syncVideoFrameZValues(selected.frameCount);
    const targetIds: string[] = [];
    for (let i = 0; i < selected.frameCount; i++) {
      targetIds.push(`${selected.id}_frame_${i}`);
    }
    return { targetIds, initialZValues: initial, finalZValues: final };
  }, [selected.frameCount, selected.id]);

  return (
    <div className="grid grid-cols-2 gap-x-1.5 gap-y-3">
      <div className="space-y-1 col-span-2">
        <Label>视频属性</Label>
        <div className="text-sm text-muted-foreground space-y-1">
          <div>帧数：{selected.frameCount || 0}</div>
          <div>帧率：{selected.fps || 30}</div>
          <div>时长：{((selected.duration || 0).toFixed(2))}秒</div>
        </div>
      </div>
      <div className="space-y-1.5 col-span-2">
        <Button type="button" className="w-full" onClick={() => convertVideoToFrameLayers(selected.id)}>
          一键转帧图层（桌面循环）
        </Button>
        <p className="text-xs text-muted-foreground">
          视频还没转图层时点这个：自己抽帧成帧图层（和锁屏同步同一套），铺满画布，桌面循环播。
        </p>
      </div>
      <div className="space-y-1 col-span-2">
        <Label htmlFor="video-calculation-mode">计算模式</Label>
        <Select
          value={selected.calculationMode || 'discrete'}
          onValueChange={(v) => updateLayer(selected.id, { calculationMode: (v as 'linear' | 'discrete') } as any)}
          disabled={isSyncWithState}
        >
          <SelectTrigger id="video-calculation-mode" className="w-full">
            <SelectValue placeholder="选择模式" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="linear">线性</SelectItem>
            <SelectItem value="discrete">离散</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          线性是帧数值平滑过渡；离散是帧与帧之间直接跳变、没有插值。
        </p>
      </div>
      <div className="space-y-1 col-span-2">
        <div className="flex items-center justify-between">
          <Label>自动倒放</Label>
          <Switch
            checked={!!selected.autoReverses}
            onCheckedChange={(checked) => updateLayer(selected.id, { autoReverses: checked } as any)}
            disabled={isSyncWithState}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          开启后，视频会先正放、再倒放，循环播放。
        </p>
      </div>

      <div className="space-y-1 col-span-2">
        <div className="flex items-center justify-between">
          <Label>与状态切换同步</Label>
          <Switch
            checked={!!selected.syncWWithState}
            onCheckedChange={(checked) => {
              if (checked) {
                const children = buildSyncVideoChildren({
                  videoId: selected.id,
                  frameCount: selected.frameCount,
                  framePrefix: selected.framePrefix || `${selected.id}_frame_`,
                  frameExtension: selected.frameExtension || ".jpg",
                  frameFiles: selected.frameFiles,
                  width: selected.size.w,
                  height: selected.size.h,
                  // 帧清晰度跟着图层走：3 倍帧的子图层写 contentsScale=3，1 倍写 1。
                  contentsScale: selected.contentsScale ?? 1,
                });
                updateLayer(selected.id, { syncWWithState: checked, children } as any);
                updateBatchSpecificStateOverride(
                  targetIds,
                  'zPosition',
                  {
                    Locked: initialZValues,
                    Unlock: finalZValues,
                    Sleep: initialZValues
                  },
                );
              } else {
                updateLayer(selected.id, { syncWWithState: checked, children: [], syncStateFrameMode: {} } as any)
              }
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          开启后，视频会跟随状态切换同步播放。
        </p>
        {isSyncWithState && (
          <div className="mt-2 space-y-2">
            {(['Locked', 'Unlock', 'Sleep'] as const).map((stateName) => (
              <div key={stateName} className="flex items-center justify-between gap-2 text-xs">
                <span>{stateName === "Locked" ? "锁屏" : stateName === "Unlock" ? "解锁" : "睡眠"}</span>
                <Select
                  value={modeByState[stateName]}
                  onValueChange={(v) => {
                    const nextModes = {
                      ...(syncStateFrameMode || {}),
                      [stateName]: v as SyncStateFrameMode,
                    };
                    updateBatchSpecificStateOverride(
                      targetIds,
                      'zPosition',
                      { [stateName]: v === BEGINNING ? initialZValues : finalZValues }
                    );
                    updateLayer(selected.id, { syncStateFrameMode: nextModes } as any);
                  }}
                >
                  <SelectTrigger className="w-28 h-7 px-2 py-1 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={BEGINNING}>开始</SelectItem>
                    <SelectItem value={END}>结束</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
