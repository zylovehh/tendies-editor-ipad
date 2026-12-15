import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sanitizeFilename } from "@/lib/editor/file-utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { useEditor } from "./editor-context";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { VideoLayer } from "@/lib/ca/types";
import { extractVideoFrames, extractGifFrames, MAX_LOOP_FRAMES, MAX_UNLOCK_FRAMES } from "@/lib/video-frames";
import { DEFAULT_SYNC_STATE_FRAME_MODE } from "@/lib/video-sync";

interface VideoLayerDialogProps {
  setVideoLayerIsOpen: (open: boolean) => void;
  open: boolean;
}

const calculateFrameAssetsSize = (assets: Array<{ dataURL: string; filename: string }>): number => {
  let totalBytes = 0;
  for (const asset of assets) {
    const base64Data = asset.dataURL.split(',')[1] || '';
    const padding = (base64Data.match(/=/g) || []).length;
    totalBytes += (base64Data.length * 3) / 4 - padding;
  }
  return totalBytes;
};

const formatBytes = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `~${Math.round((bytes / Math.pow(k, i)) * 100) / 100} ${sizes[i]}`;
};

export default function VideoLayerDialog({
  setVideoLayerIsOpen,
  open
}: VideoLayerDialogProps) {
  const maxDuration = 12;

  const { addVideoLayer, doc } = useEditor()
  const canvasW = doc?.meta.width || 390;
  const canvasH = doc?.meta.height || 844;
  const videoInputRef = useRef<HTMLInputElement>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [fps, setFps] = useState<string>("30");
  // 实际抽帧用的帧率：所选档位与视频原帧率取小（原帧率低就不硬升，见 lib/video-frames.ts）。
  const [extractedFps, setExtractedFps] = useState<number>(30);
  const [isLoading, setIsLoading] = useState(false);
  const [frameCount, setFrameCount] = useState<number>(0);
  const [currentFrame, setCurrentFrame] = useState<number>(0);
  const [wasCapped, setWasCapped] = useState<boolean>(false);
  const [frameAssets, setFrameAssets] = useState<Array<{ dataURL: string; filename: string }>>([]);
  const [frameAssetsSize, setFrameAssetsSize] = useState<number>(0);
  const [width, setWidth] = useState<number>(0);
  const [height, setHeight] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [resizeVideo, setResizeVideo] = useState<boolean>(true);
  const [quality, setQuality] = useState<number>(0.85);
  // 帧清晰度：标准 1 倍存画布像素（包小、手机解码轻松），高清 3 倍存 3 倍像素
  //（最清楚、包大）；默认标准，保持现在的行为不变，选高清才走 3 倍。
  const [frameScale, setFrameScale] = useState<number>(1);
  // 与解锁同步播（开花视频）：跟着锁屏/解锁切换播，帧数上限 120（V1.9.0 规矩）；
  // 不勾就是循环播，上限 400。勾上后重新按 120 抽帧。
  const [syncWithState, setSyncWithState] = useState<boolean>(false);
  const maxFrames = syncWithState ? MAX_UNLOCK_FRAMES : MAX_LOOP_FRAMES;
  const isGif = /image\/gif/i.test(videoFile?.type || '') || /\.gif$/i.test(videoFile?.name || '');
  // 帧文件后缀：视频用 .jpg、GIF 用 .webp（2026-12-10 修）：
  // Safari/WKWebView 的 canvas 编不了 WebP，toDataURL('image/webp', quality)
  // 会悄悄回退成 PNG——PNG 不认 quality 参数，滑块等于白拉，帧还存成无损大图
  // （用户实测：3 倍 1170×2532、质量 10%，Layer Size 仍 123.89MB，就是 PNG 的体积）。
  // 视频帧是不透明的，JPEG 编码在 Safari 和 Chrome 里都认 quality，改 JPEG 后
  // 滑块才真正管用；GIF 可能带透明，留 .webp（Safari 回退成 PNG 也保得住透明）。
  // 其余视频帧路径本来就是 .jpg（editor-context 的 addVideoLayerFromFile、
  // normalizeImportedVideoLayers 重抽、VideoTab 同步子图层默认 ".jpg"），这里改完就一致了。
  const frameExtension = isGif ? '.webp' : '.jpg';
  const rawName = videoFile?.name && typeof videoFile.name === 'string' ? videoFile.name : '视频图层';
  const nameSansExt = rawName.replace(/\.[a-z0-9]+$/i, '');
  const safeName = sanitizeFilename(nameSansExt) || 'Video_Layer';
  const framePrefix = `${safeName}_`;

  useEffect(() => {
    if (!open) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    }
    setVideoFile(null);
    setFps("30");
    setExtractedFps(30);
    setIsLoading(false);
    setFrameCount(0);
    setCurrentFrame(0);
    setWasCapped(false);
    setFrameAssets([]);
    setFrameAssetsSize(0);
    setWidth(0);
    setHeight(0);
    setDuration(0);
    setResizeVideo(true);
    setQuality(0.85);
    setFrameScale(1);
    setSyncWithState(false);
    if (videoInputRef.current) {
      videoInputRef.current.value = '';
    }
    if (open) {
      const timer = setTimeout(() => {
        videoInputRef.current?.click();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setVideoFile(file);
    }
    if (videoInputRef.current) {
      videoInputRef.current.value = '';
    }
  };

  useEffect(() => {
    if (isGif) {
      setFps("15");
      setQuality(1);
    } else {
      setFps("30");
      setQuality(0.85);
    }
  }, [isGif])

  useEffect(() => {
    if (!videoFile) {
      setFrameAssets([]);
      setFrameAssetsSize(0);
      return;
    }

    const extractFrames = async () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;

      setIsLoading(true);
      setWasCapped(false);
      try {
        if (isGif) {
          // GIF 固定 15 帧/秒；帧按清晰度倍率存（1 倍画布像素、3 倍 3 倍像素）；同步播时同样只取前 120 帧。
          const res = await extractGifFrames(videoFile, {
            maxFrames,
            canvasWidth: canvasW * frameScale,
            canvasHeight: canvasH * frameScale,
            framePrefix,
            frameExtension,
            quality,
            signal,
            onProgress: (current, total) => { setCurrentFrame(current); setFrameCount(total); },
          });
          if (!signal.aborted) {
            setFrameAssets(res.assets);
            setExtractedFps(res.fps);
            setWidth(res.width);
            setHeight(res.height);
            setDuration(res.duration);
            setFrameCount(res.frameCount);
            setCurrentFrame(res.frameCount);
            setWasCapped(res.capped);
            setFrameAssetsSize(calculateFrameAssetsSize(res.assets));
          }
        } else {
          // 视频逐帧解成图片存：帧按清晰度倍率存（1 倍画布像素、3 倍 3 倍像素），循环视频最多 400 帧、解锁同步最多 120 帧。
          const res = await extractVideoFrames(videoFile, {
            selectedFps: Number(fps),
            maxFrames,
            canvasWidth: canvasW * frameScale,
            canvasHeight: canvasH * frameScale,
            framePrefix,
            frameExtension,
            quality,
            resize: resizeVideo,
            signal,
            onProgress: (current, total) => { setCurrentFrame(current); setFrameCount(total); },
          });
          if (!signal.aborted) {
            setFrameAssets(res.assets);
            setExtractedFps(res.fps);
            setWidth(res.width);
            setHeight(res.height);
            setDuration(res.duration);
            setFrameCount(res.frameCount);
            setCurrentFrame(res.frameCount);
            setWasCapped(res.capped);
            setFrameAssetsSize(calculateFrameAssetsSize(res.assets));
          }
        }
      } catch (e: any) {
        if (e.name !== 'AbortError') {
          console.error('Error extracting frames:', e);
        }
        if (!signal.aborted) {
          setFrameAssets([]);
          setFrameAssetsSize(0);
          setWasCapped(false);
        }
      } finally {
        if (!signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    extractFrames();
  }, [videoFile, fps, resizeVideo, quality, syncWithState, maxFrames, frameScale]);

  const handleCreateVideoLayer = async () => {
    if (videoFile) {
      const newVideoLayer: Partial<VideoLayer> = {
        name: videoFile.name,
        frameCount: frameAssets.length,
        fps: extractedFps || Number(fps),
        duration,
        framePrefix,
        frameExtension,
        // 帧序列是整张图直接跳帧，默认离散，不用线性插值逐帧算过渡。
        calculationMode: 'discrete',
        // 帧清晰度（1 倍/3 倍）：帧图像素是点尺寸的几倍，导出写 contentsScale。
        contentsScale: frameScale,
        // 勾了“与解锁同步播”，帧图层跟着锁屏/解锁切（和检查器开关同一套）。
        ...(syncWithState ? { syncWWithState: true, syncStateFrameMode: { ...DEFAULT_SYNC_STATE_FRAME_MODE } } : {}),
      };
      addVideoLayer(newVideoLayer, width, height, frameAssets);
      setVideoLayerIsOpen(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setVideoLayerIsOpen}>
      {/* 横屏下视口只有 430/390 高，弹窗内容约 470 高会上下溢出、标题和底部按钮被裁：
          高度锁到视口内（留 2rem 边距），超了在弹窗内部滚；矮屏下再收紧内边距和间距，
          932×430 里能整版塞下不用滚，844×390 滚一小截就到按钮（2026-12-09 手机横屏反馈）。
          只改这个弹窗，不动共享 Dialog。 */}
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto [@media(max-height:500px)]:gap-2 [@media(max-height:500px)]:p-4">
        <DialogHeader>
          <DialogTitle>视频图层</DialogTitle>
          <DialogDescription>
            上传视频或 GIF 创建视频图层，视频会被转成一帧帧图片。
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Input
            type="file"
            accept="video/*,image/gif"
            ref={videoInputRef}
            onChange={handleVideoFileChange}
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => videoInputRef.current?.click()}
            className="min-w-0"
          >
            <Upload className="h-4 w-4 mr-2 shrink-0" />
            <span className="truncate">{videoFile ? videoFile.name : "选择视频或 GIF"}</span>
          </Button>
          <Select value={isGif ? "15" : fps} disabled={isGif} onValueChange={(value) => setFps(value)}>
            <SelectTrigger className="w-24">
              <SelectValue placeholder="选择每秒帧数" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="5">5 帧/秒</SelectItem>
              <SelectItem value="15">15 帧/秒</SelectItem>
              <SelectItem value="30">30 帧/秒</SelectItem>
              <SelectItem value="60">60 帧/秒</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {videoFile && !isGif &&
          <div className="flex items-center gap-2">
            <Checkbox id="resize-video" checked={resizeVideo} onCheckedChange={(checked: boolean) => setResizeVideo(checked)} />
            <Label htmlFor="resize-video">调整到画布尺寸</Label>
          </div>
        }
        {videoFile &&
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Checkbox id="sync-with-state" checked={syncWithState} onCheckedChange={(checked: boolean) => setSyncWithState(checked)} />
              <Label htmlFor="sync-with-state">与解锁同步播</Label>
            </div>
            {syncWithState && (
              <p className="text-xs text-muted-foreground pl-6">
                跟着锁屏/解锁切换播，首帧在锁定态、末帧在解锁态，最多取前 120 帧。
              </p>
            )}
          </div>
        }
        {videoFile &&
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="frame-clarity">帧清晰度</Label>
              <Select value={String(frameScale)} onValueChange={(v) => setFrameScale(Number(v))}>
                <SelectTrigger id="frame-clarity" className="w-40">
                  <SelectValue placeholder="选择清晰度" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">标准（1 倍）</SelectItem>
                  <SelectItem value="3">高清（3 倍）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              标准存画布像素（{canvasW}×{canvasH}），包小、手机解码轻松；高清存 3 倍（{canvasW * 3}×{canvasH * 3}），最清楚、包大。
            </p>
          </div>
        }
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>帧质量</Label>
            <span className="text-sm text-muted-foreground">{Math.round(quality * 100)}%</span>
          </div>
          <Slider
            value={[quality * 100]}
            min={10}
            max={100}
            step={5}
            onValueChange={([val]) => setQuality(val / 100)}
          />
          <p className="text-xs text-muted-foreground">
            质量越低，文件越小。
          </p>
        </div>
        <Label>尺寸：{width}×{height} 像素</Label>
        <Label>时长：{duration.toFixed(2)} 秒</Label>
        {wasCapped && (
          <p className="text-xs text-muted-foreground">
            视频较长，已按{syncWithState ? "解锁同步" : "循环"}上限取前 {maxFrames} 帧。
          </p>
        )}
        <div className="space-y-2">
          <Label>
            Layer Size: {isLoading ? `Generating frames... (${currentFrame}/${frameCount})` : frameAssetsSize > 0 ? formatBytes(frameAssetsSize) : '0 Bytes'}
          </Label>
          {!isLoading && frameAssetsSize > 30 * 1024 * 1024 && (
            <Alert variant="destructive">
              <AlertDescription>
                警告：图层大小超过 30MB，可能会影响性能和内存占用。
              </AlertDescription>
            </Alert>
          )}
        </div>
        <Progress value={frameCount > 0 ? (currentFrame / frameCount) * 100 : 0} max={100} />
        <Alert>
          <AlertDescription>
            {isGif
              ? "GIF 会自动用 15 帧/秒，以获得最佳性能。"
              : "提示：推荐 30 帧/秒以获得最佳性能；更高的帧率（60 帧/秒）更适合与状态切换同步的视频，但会增大文件。"
            }
          </AlertDescription>
        </Alert>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setVideoLayerIsOpen(false)}>
            Cancel
          </Button>
          <Button onClick={handleCreateVideoLayer} disabled={!videoFile || isLoading}>
            创建视频图层
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}