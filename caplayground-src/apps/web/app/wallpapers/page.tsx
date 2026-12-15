// 列表页：只列本机项目，离线可用，不走任何联网接口。
// 根布局里没挂 Toaster（全 App 的 toast 调用本来都只写状态、不显示），
// 列表页自己挂一个，点了“用壁纸匣打开”后的“正在传给壁纸匣”才看得见。
// 顶栏：左上角返回按钮回项目页；顶部留安全区，标题不顶到状态栏。
import { ArrowLeft } from "lucide-react"
import { LocalWallpapersGrid } from "./LocalWallpapersGrid"
import { Toaster } from "@/components/ui/toaster"

export default function WallpapersPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-6 caplay-safe-top">
      <a href="/projects.html" aria-label="返回项目页" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-1">
        <ArrowLeft className="h-4 w-4" />
        返回
      </a>
      <h1 className="text-2xl font-semibold mb-1">壁纸</h1>
      <p className="text-sm text-muted-foreground mb-6">本机项目，不联网；点“用壁纸匣打开”就把项目导成包递给壁纸匣。</p>
      <LocalWallpapersGrid />
      <Toaster />
    </main>
  )
}
