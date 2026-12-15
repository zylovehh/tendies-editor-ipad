import React, {
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  ReactNode,
} from "react";

type TimelineStateType = {
  currentTime: number;
  duration: number;
};

type TimelineControlType = {
  isPlaying: boolean;
  play: () => void;
  pause: () => void;
  stop: () => void;
  setTime: (t: number) => void;
  setDuration: (d: number) => void;
  // 当前时间的可变引用：每帧更新，不触发 React 重渲染。
  // 播放动画的图层直接读它，不用订阅 currentTime 状态。
  currentTimeRef: React.MutableRefObject<number>;
  // 每次定点跳转（拖动时间轴、停止）+1，图层靠它知道要重新对齐动画时间。
  seekVersion: number;
};

type TimelineContextType = TimelineStateType & TimelineControlType;

const TimelineStateContext = createContext<TimelineStateType | null>(null);
const TimelineControlContext = createContext<TimelineControlType | null>(null);

export const useTimeline = () => {
  const state = useContext(TimelineStateContext);
  const control = useContext(TimelineControlContext);
  if (!state || !control) throw new Error("useTimeline must be used inside <TimelineProvider>");
  return { ...state, ...control };
};

// 只关心播放/暂停/跳转的消费者用这个：currentTime 每帧变也不会让它重渲染。
export const useTimelineControls = () => {
  const control = useContext(TimelineControlContext);
  if (!control) throw new Error("useTimelineControls must be used inside <TimelineProvider>");
  return control;
};

type Props = {
  children: ReactNode;
  initialDuration?: number;
};

export const TimelineProvider: React.FC<Props> = ({
  children,
  initialDuration = Infinity,
}) => {
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekVersion, setSeekVersion] = useState(0);

  const currentTimeRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  const setTime = useCallback((t: number) => {
    setCurrentTime((prev) => {
      const next = Math.max(0, Math.min(t, duration));
      currentTimeRef.current = next;
      return next;
    });
    // currentTimeRef 在上面更新器里可能被 StrictMode 双调，兜底再写一次。
    currentTimeRef.current = Math.max(0, Math.min(t, duration));
    setSeekVersion((v) => v + 1);
  }, [duration]);

  const tick = useCallback((timestamp: number) => {
    if (!isPlaying) return;

    if (lastFrameTimeRef.current == null) {
      lastFrameTimeRef.current = timestamp;
    }

    const delta = timestamp - lastFrameTimeRef.current;
    lastFrameTimeRef.current = timestamp;

    const next = currentTimeRef.current + delta;
    if (next >= duration) {
      currentTimeRef.current = duration;
      setCurrentTime(duration);
      setIsPlaying(false);
      return;
    }
    currentTimeRef.current = next;
    setCurrentTime(next);

    rafIdRef.current = requestAnimationFrame(tick);
  }, [isPlaying, duration]);

  const play = useCallback(() => {
    setIsPlaying(true);
  }, []);

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const stop = useCallback(() => {
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setSeekVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (isPlaying) {
      lastFrameTimeRef.current = null;
      rafIdRef.current = requestAnimationFrame(tick);
    } else if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    return () => {
      if (rafIdRef.current != null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [isPlaying, tick]);

  const stateValue = useMemo<TimelineStateType>(
    () => ({ currentTime, duration }),
    [currentTime, duration]
  );

  const controlValue = useMemo<TimelineControlType>(
    () => ({
      isPlaying,
      play,
      pause,
      stop,
      setTime,
      setDuration,
      currentTimeRef,
      seekVersion,
    }),
    [isPlaying, play, pause, stop, setTime, setDuration, seekVersion]
  );

  return (
    <TimelineControlContext.Provider value={controlValue}>
      <TimelineStateContext.Provider value={stateValue}>
        {children}
      </TimelineStateContext.Provider>
    </TimelineControlContext.Provider>
  );
};
