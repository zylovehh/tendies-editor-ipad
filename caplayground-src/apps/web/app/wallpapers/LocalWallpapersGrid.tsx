// 列表页：只列本机项目，不走任何联网接口。
// 数据源跟项目页同一份本机存储：listProjects（原生桥优先、OPFS 兜底，
// 原生侧是固定 projectId "meta"、路径 "projects.json" 的那份列表）。
// 封面跟项目页同一套做法：有 thumb.jpg 直接用，没有就按 project.json 现画一张存下来再用。
// 卡片样子和按钮做法复用画廊页已有的那套（Card + AspectRatio + 三个按钮）。
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Download, Edit } from "lucide-react"
import { listProjects } from "@/lib/storage"
import { nsLoadBytesIfExists, nsLoadTextIfExists, nsSave } from "@/lib/native-storage"
import { jsonToProjectDoc } from "@/lib/project-json"
import { buildProjectTendiesBlob } from "@/lib/export-project-tendies"
import { useToast } from "@/hooks/use-toast"

interface LocalProject {
  id: string
  name: string
  createdAt: string
  width?: number
  height?: number
}

// 下载文件名保留中文，只洗路径非法字符。
function safeFileName(name: string): string {
  const safe = (name || "wallpaper").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[-.\s]+|[-.\s]+$/g, "")
  return safe || "wallpaper"
}

export function LocalWallpapersGrid() {
  const router = useRouter()
  const { toast } = useToast()
  const [projects, setProjects] = useState<LocalProject[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [q, setQ] = useState("")
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({})
  const thumbLoadingRef = useRef<Set<string>>(new Set())
  // 正在产包的项目（一次只做一个，防重复点）。
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await listProjects()
        if (cancelled) return
        // 新的在前面。
        setProjects([...list].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")))
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => { cancelled = true }
  }, [])

  // 读一张卡片的缩略图：有 thumb.jpg 就直接用；老项目没有就现画一张存下来再用（只画一次）。
  const loadThumb = useCallback(async (project: LocalProject) => {
    if (thumbUrls[project.id] || thumbLoadingRef.current.has(project.id)) return
    thumbLoadingRef.current.add(project.id)
    try {
      let buf = await nsLoadBytesIfExists(project.id, "thumb.jpg")
      if (!buf) {
        const pjText = await nsLoadTextIfExists(project.id, "project.json")
        if (pjText) {
          const parsed = jsonToProjectDoc(JSON.parse(pjText), { id: project.id, name: project.name, width: project.width || 390, height: project.height || 844 } as any)
          const { generateViewerThumb } = await import("@/lib/viewer-thumb")
          const blob = await generateViewerThumb(parsed, project.id)
          await nsSave(project.id, "thumb.jpg", blob)
          buf = await blob.arrayBuffer()
        }
      }
      if (buf) {
        const url = URL.createObjectURL(new Blob([buf], { type: "image/jpeg" }))
        setThumbUrls((prev) => ({ ...prev, [project.id]: url }))
      }
    } catch { /* 这张没图就先空着，不卡住别的卡片 */ }
    finally {
      thumbLoadingRef.current.delete(project.id)
    }
  }, [thumbUrls])

  useEffect(() => {
    // 封面一张张读，读坏一张不影响别的。
    for (const p of projects) loadThumb(p)
  }, [projects, loadThumb])

  useEffect(() => () => {
    Object.values(thumbUrls).forEach((u) => URL.revokeObjectURL(u))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 产包 + 下载：跟画廊页“用壁纸匣打开”同一套做法——先把包下下来，
  // 再走 <a download> 触发下载；编辑器 App 里原生会接管 blob 下载，
  // 存到临时目录后弹系统分享单，用户在分享单里选壁纸匣，包就递过去了。
  // 区别只是包的来源：画廊页是从网上拉现成的包，这里是把本机项目现场导成包。
  const downloadBlob = useCallback((blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = blobUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    // WKWebView 的下载委托是异步读 blob，立即 revoke 会把包撤掉导致导出无文件；延后 60 秒再撤。
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000)
  }, [])

  const handleOpenInInstaller = useCallback(async (project: LocalProject) => {
    if (busyId) return
    try {
      setBusyId(project.id)
      // 不用 response.blob()：十几 MB 的大包在部分浏览器里正文流会断，
      // 先拿 arrayBuffer 再包成 Blob，一样的字节，走得稳。
      const blob = await buildProjectTendiesBlob(project.id)
      const buf = await blob.arrayBuffer()
      const out = new Blob([buf], { type: "application/octet-stream" })
      downloadBlob(out, `${safeFileName(project.name)}.tendies`)
      // App 里有原生桥、浏览器里没有：文案按地方说清楚（别按协议名判断，换 origin 后协议名会变）。
      const inEditorApp = typeof window !== "undefined" && !!(window as any).webkit?.messageHandlers?.tendiesLocal
      toast({
        title: "正在传给壁纸匣",
        description: inEditorApp
          ? "App 里会弹出分享单，选壁纸匣就行。"
          : "包已存到文件，再从文件分享给壁纸匣就行。",
      })
    } catch (err) {
      console.error("Failed to open wallpaper in installer", err)
      toast({
        title: "传给壁纸匣失败",
        description: err instanceof Error ? err.message : "包没导出来，请再试一次。",
        variant: "destructive",
      })
    } finally {
      setBusyId(null)
    }
  }, [busyId, downloadBlob, toast])

  const handleDownload = useCallback(async (project: LocalProject) => {
    if (busyId) return
    try {
      setBusyId(project.id)
      const blob = await buildProjectTendiesBlob(project.id)
      const buf = await blob.arrayBuffer()
      const out = new Blob([buf], { type: "application/octet-stream" })
      downloadBlob(out, `${safeFileName(project.name)}.tendies`)
      toast({ title: "已开始下载", description: `${project.name}.tendies` })
    } catch (err) {
      console.error("Failed to download wallpaper", err)
      toast({
        title: "下载失败",
        description: err instanceof Error ? err.message : "包没导出来，请再试一次。",
        variant: "destructive",
      })
    } finally {
      setBusyId(null)
    }
  }, [busyId, downloadBlob, toast])

  const filtered = projects.filter((p) => {
    const t = q.trim().toLowerCase()
    if (!t) return true
    return p.name.toLowerCase().includes(t)
  })

  if (!loaded) {
    return <p className="text-sm text-muted-foreground">正在读本机项目…</p>
  }

  if (loadError) {
    return <p className="text-sm text-destructive">本机项目读不出来：{loadError}</p>
  }

  if (projects.length === 0) {
    return (
      <div className="rounded-md border p-6 text-center space-y-3">
        <p className="text-sm text-muted-foreground">本机还没有项目，先去项目页新建或导入一个吧。</p>
        <Button asChild>
          <Link href="/projects">去项目页</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="max-w-xl mx-auto w-full">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="按名字搜本机项目…"
          className="flex-1"
        />
      </div>

      <div className="grid gap-6 sm:gap-7 md:gap-8 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((project) => {
          const thumb = thumbUrls[project.id]
          const busy = busyId === project.id
          return (
            <Card key={project.id} data-project-id={project.id} className="overflow-hidden p-0">
              <CardContent className="p-4">
                <div className="mb-3 overflow-hidden rounded-md border bg-background">
                  <AspectRatio ratio={1} className="flex items-center justify-center">
                    {thumb ? (
                      <img src={thumb} alt={`${project.name} preview`} className="w-full h-full object-contain" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
                        {project.width} × {project.height}
                      </div>
                    )}
                  </AspectRatio>
                </div>

                <h3 className="font-medium line-clamp-1 mb-1">{project.name}</h3>
                <p className="text-xs text-muted-foreground line-clamp-1 mb-4">
                  {project.width} × {project.height}
                  {project.createdAt ? ` · ${new Date(project.createdAt).toLocaleDateString()}` : ""}
                </p>
                <div className="flex flex-col gap-2">
                  <Button
                    className="w-full"
                    onClick={() => handleOpenInInstaller(project)}
                    disabled={busy}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    {busy ? "正在准备…" : "用壁纸匣打开"}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => handleDownload(project)}
                    disabled={busy}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    {busy ? "正在准备…" : "下载 .tendies"}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => router.push(`/editor/${project.id}`)}
                  >
                    <Edit className="h-4 w-4 mr-2" />
                    Open in Editor
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {filtered.length === 0 && (
        <p className="text-sm text-muted-foreground text-center">没找到叫这个名字的本机项目。</p>
      )}
    </div>
  )
}
