import { useState } from "react";
import Timeline from "./Timeline";
import { useTimelineControls } from "@/context/TimelineContext";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronDown, ChevronUp, Play, Pause, RotateCcw } from "lucide-react";

export default function TimelineControls() {
  // currentTime 每帧变，这里用不到它，别订阅（不然时间轴面板跟着每帧重渲染）
  const { isPlaying, pause, play, setTime } = useTimelineControls();
  const [showTimeline, setShowTimeline] = useState(false);
  const ArrowComponent = showTimeline ? ChevronDown : ChevronUp;
  return (
    <>
      {showTimeline && (
        <Timeline />
      )}
      <div className="absolute right-2 bottom-2 z-10 flex flex-col items-center gap-0">
        <Button
          type="button"
          className="h-9 w-9 p-0 rounded-t-lg rounded-b-none border-b-0"
          variant="secondary"
          aria-label={isPlaying ? '暂停' : '播放'}
          title={isPlaying ? '暂停' : '播放'}
          onClick={() => isPlaying ? pause() : play()}
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <Button
          type="button"
          className="h-9 w-9 p-0 rounded-none border-b-0"
          variant="outline"
          aria-label="重新开始"
          title="重新开始"
          onClick={() => setTime(0)}
        >
          <RotateCcw className="h-4 w-4" />
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              className="h-8 w-9 p-0 rounded-b-lg rounded-t-none"
              variant="outline"
              aria-label={showTimeline ? '隐藏时间轴' : '显示时间轴'}
              title={showTimeline ? '隐藏时间轴' : '显示时间轴'}
              onClick={() => setShowTimeline((v: boolean) => !v)}
            >
              <ArrowComponent className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{showTimeline ? '隐藏时间轴' : '显示时间轴'}</TooltipContent>
        </Tooltip>
      </div>
    </>
  );
}