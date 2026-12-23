"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Pencil, Trash2, Sun, Moon, Keyboard, PanelLeft, PanelRight, Settings as Gear, ArrowUpDown, Layers as LayersIcon, Check, X, MoreVertical, Eye, EyeOff, Undo2, Redo2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useEditor } from "./editor-context";
import { variantDef } from "@/lib/dual-size-export";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useState, JSX } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getProject, updateProject, deleteProject, isUsingOPFS } from "@/lib/storage";
import { SettingsPanel } from "./settings-panel";
import { ExportDialog } from "./ExportDialog";


interface ProjectMeta { id: string; name: string; width?: number; height?: number; createdAt?: string }

type MenuBarProps = {
  projectId: string;
  showLeft?: boolean;
  showRight?: boolean;
  toggleLeft?: () => void;
  toggleRight?: () => void;
  leftWidth?: number;
  rightWidth?: number;
  setLeftWidth?: (n: number) => void;
  setRightWidth?: (n: number) => void;
};

export function MenuBar({ projectId, showLeft = true, showRight = true, toggleLeft, toggleRight, leftWidth, rightWidth, setLeftWidth, setRightWidth }: MenuBarProps) {
  const router = useRouter();
  const { doc, undo, redo, setDoc, activeCA, setActiveCA, selectLayer, activeVariant, savingStatus, lastSavedAt, flushPersist, lastSaveError } = useEditor();
  const { toast } = useToast();

  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [name, setName] = useState("");
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [showManualSave, setShowManualSave] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showBackground, setShowBackground] = useLocalStorage<boolean>("caplay_preview_show_background", true);
  // 深景/陀螺仪单文件里背景、漂浮是同一画布下的两个组，两边都能选：
  // 点哪边就选中哪个组，后续添加/编辑落到那组。
  const gyroGroupOf = (name: string) => doc?.docs?.wallpaper?.layers?.find((l: any) => l.name === name);
  const gyroCanvas: 'background' | 'floating' | null = (() => {
    if (!doc?.meta.gyroEnabled) return null;
    const sel = doc.docs?.wallpaper?.selectedId;
    const contains = (l: any): boolean => l.id === sel || (l.children || []).some(contains);
    if (gyroGroupOf('BACKGROUND') && contains(gyroGroupOf('BACKGROUND'))) return 'background';
    if (gyroGroupOf('FLOATING') && contains(gyroGroupOf('FLOATING'))) return 'floating';
    return null;
  })();
  const pickGyroCanvas = (which: 'background' | 'floating') => {
    setActiveCA('wallpaper');
    const g = gyroGroupOf(which === 'background' ? 'BACKGROUND' : 'FLOATING');
    if (g) selectLayer(g.id);
  };

  const [latestVersion, setLatestVersion] = useState<string | null>(null);

  useEffect(() => {
    if (doc?.meta.name) setName(doc.meta.name);
  }, [doc?.meta.name]);

  useEffect(() => {
    setMounted(true);
  }, []);


  useEffect(() => {
    let aborted = false;
    (async () => {
      try {
        const resp = await fetch('https://api.github.com/repos/CAPlayground/CAPlayground/tags?per_page=100', {
          headers: { 'Accept': 'application/vnd.github+json' },
        });
        if (!resp.ok) throw new Error(`Failed to fetch tags: ${resp.status}`);
        const data: Array<{ name: string }> = await resp.json();
        const normalize = (n: string) => (n.startsWith('v') ? n.slice(1) : n);
        const isSemverish = (n: string) => /^\d+(?:\.\d+){0,2}(?:-.+)?$/.test(n);
        const versions = data.map(t => normalize(t.name)).filter(isSemverish);
        if (versions.length === 0) return;
        const toNums = (v: string) => v.split('-')[0].split('.').map(x => parseInt(x, 10));
        versions.sort((a, b) => {
          const A = toNums(a), B = toNums(b);
          const len = Math.max(A.length, B.length);
          for (let i = 0; i < len; i++) {
            const ai = A[i] ?? 0; const bi = B[i] ?? 0;
            if (ai !== bi) return bi - ai;
          }
          return 0;
        });
        const top = versions[0];
        const topWithPrefix = data.find(t => normalize(t.name) === top)?.name ?? top;
        if (!aborted) setLatestVersion(topWithPrefix);
      } catch (e) {
        console.warn('Failed to load latest version', e);
      }
    })();
    return () => { aborted = true; };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod) {
        if (e.key === 'Escape' && settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
          return;
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (e.shiftKey && key === 'l') {
        e.preventDefault();
        toggleLeft?.();
      } else if (e.shiftKey && key === 'i') {
        e.preventDefault();
        toggleRight?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, toggleLeft, toggleRight, settingsOpen]);


  const performRename = async () => {
    if (!name.trim()) return;
    const proj = await getProject(projectId);
    if (proj) await updateProject({ ...proj, name: name.trim() });
    setDoc((prev) => {
      if (!prev) return prev;
      return { ...prev, meta: { ...prev.meta, name: name.trim() } };
    });
    setRenameOpen(false);
  };

  const performDelete = async () => {
    await deleteProject(projectId);
    window.location.href = "/projects";
  };

  return (
    <div className="relative w-full flex flex-nowrap items-center justify-between gap-x-1 sm:gap-x-2 px-2 sm:px-3 pb-0.5 caplay-glass-bar" style={{ paddingTop: "max(8px, env(safe-area-inset-top))", minHeight: 44 }}>
      {/* 尺寸数字：顶栏正中间的空地方，切哪套显示哪套的数（手机 390×844、iPad 竖屏 820×1180、
          iPad 横屏 1180×820、Duo 外屏 466×678、Duo 内屏 964×678）；横屏竖屏都放这里。
          绝对居中、不占布局、不挡点按；底栏不再放数字，只留五个切换按钮。 */}
      <div className="pointer-events-none absolute left-[55%] sm:left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" data-dimension-label>
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {variantDef(activeVariant).width}×{variantDef(activeVariant).height}
        </span>
      </div>
      {/* 竖屏顶栏一排：390px 竖屏下所有按钮排在一行，地方不够就缩小按钮（返回/面板键 36px、导出矮一档），
          项目名收窄到 72px，超了截断；不换行。宽屏恢复原来尺寸。 */}
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        {/* 返回：就一个箭头，不带框、不带底，点一下直接回项目列表（先存盘，最多等 1.5 秒）。
            以前返回藏在下拉菜单里，竖屏要点两次还经常点不开，现在独立成一个键。
            画布状态下顶上贴着状态栏，键太小够不着，点按区宽屏 44px、竖屏缩到 36px，样子就是一个箭头。 */}
        <button
          className="h-9 w-9 sm:h-11 sm:w-11 flex items-center justify-center shrink-0"
          aria-label="返回项目列表"
          title="返回项目列表"
          onClick={async () => { try { await Promise.race([flushPersist(), new Promise((r) => setTimeout(r, 1500))]); } catch {} window.location.href = '/projects'; }}
        >
          <ArrowLeft className="h-5 w-5 sm:h-6 sm:w-6" />
        </button>
        {/* 项目名：点开菜单改名 / 删除；竖屏地方不够时它是唯一能缩的（截断），所以容器 min-w-0、按钮 w-full。 */}
        <div className="min-w-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="caplay-plain-btn h-8 px-1.5 sm:px-2 max-w-[72px] sm:max-w-[104px] w-full min-w-0">
                <span className="truncate">{doc?.meta.name ?? "Project"}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuItem className="cursor-pointer" onSelect={() => setRenameOpen(true)}>
                <Pencil className="h-4 w-4 mr-2" /> 重命名
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive cursor-pointer" onSelect={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4 mr-2" /> 删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {/* Undo/Redo controls：两个键必须并排，容器 flex + shrink-0，窄屏也不许上下叠。 */}
        <div className="flex shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="caplay-plain-btn h-8 w-8 p-0"
            aria-label="撤销"
            title={`${typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Z`}
            onClick={() => undo()}
          >
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="caplay-plain-btn h-8 w-8 p-0"
            aria-label="重做"
            title={`${typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + Z`}
            onClick={() => redo()}
          >
            <Redo2 className="h-4 w-4" />
          </Button>
        </div>
        {/* Saving status + storage badge */}
        <div onMouseEnter={() => setShowManualSave(true)} onMouseLeave={() => setShowManualSave(false)}>
          {showManualSave ? (
            <button
              className="text-xs px-2 py-0.5 rounded-md border border-muted-foreground/50 text-muted-foreground cursor-pointer hover:border-muted-foreground transition-colors"
              onClick={async () => { try { await flushPersist(); setShowManualSave(false); } catch { alert(lastSaveError ? `保存失败：${lastSaveError}` : '保存失败，请检查后重试。'); } }}
              title="立即保存"
            >
              手动保存
            </button>
          ) : (
            <div className="flex items-center gap-2">
              {/* Mobile: dot indicator, Desktop: text */}
              <div
                className="flex items-center gap-1.5"
                aria-live="polite"
                onClick={() => { if (savingStatus === 'error' && lastSaveError) alert(`保存失败：${lastSaveError}`); }}
                title={`${savingStatus === 'saving' ? 'Saving…' : savingStatus === 'saved' ? '已保存' : savingStatus === 'error' ? `保存失败${lastSaveError ? `：${lastSaveError}` : ''}` : '空闲'}${lastSavedAt ? ` - Last saved ${new Date(lastSavedAt).toLocaleTimeString()}` : ''}`}
              >
                <div
                  className={`w-2 h-2 rounded-full ${savingStatus === 'saving'
                      ? 'bg-amber-500 animate-pulse'
                      : savingStatus === 'saved'
                        ? 'bg-emerald-500'
                        : savingStatus === 'error'
                          ? 'bg-red-500'
                          : 'bg-gray-400'
                    }`}
                />
                <span
                  className={`hidden sm:inline text-xs ${savingStatus === 'saving'
                      ? 'text-amber-700 dark:text-amber-400'
                      : savingStatus === 'saved'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : savingStatus === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-muted-foreground'
                    }`}
                >
                  {savingStatus === 'saving' ? 'Saving…' : savingStatus === 'saved' ? '已保存' : savingStatus === 'error' ? '保存失败' : '空闲'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-2">
        {/* switch between ca files */}
        <div className="hidden md:flex flex-1 items-center justify-center">
          <div className="">
            {false ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 gap-2"
                    aria-label={`当前画布：${doc?.meta.gyroEnabled ? (gyroCanvas === 'background' ? '背景' : gyroCanvas === 'floating' ? '漂浮' : '壁纸') : activeCA === 'floating' ? '漂浮' : '背景'}`}
                    aria-expanded={false}
                    role="button"
                  >
                    <span className="text-sm">{doc?.meta.gyroEnabled ? (gyroCanvas === 'background' ? '背景' : gyroCanvas === 'floating' ? '漂浮' : '壁纸') : activeCA === 'floating' ? '漂浮' : '背景'}</span>
                    <ArrowUpDown className="h-4 w-4 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" className="w-80 p-2">
                  <DropdownMenuLabel>
                    <div className="text-sm font-medium">选择当前画布</div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {!doc?.meta.gyroEnabled && activeCA === 'floating' && (
                    <>
                      <div className="px-2 py-2">
                        <div className="flex items-center justify-between gap-3">
                          <Label htmlFor="show-background" className="text-sm">显示背景</Label>
                          <Switch id="show-background" checked={showBackground} onCheckedChange={setShowBackground} />
                        </div>
                      </div>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <div className="grid gap-2">
                    <Button
                      variant="outline"
                      onClick={() => { doc?.meta.gyroEnabled ? pickGyroCanvas('background') : setActiveCA('background'); }}
                      className={`w-full justify-start text-left py-6 ${(doc?.meta.gyroEnabled ? gyroCanvas === 'background' : activeCA === 'background') ? 'border-primary/50' : ''}`}
                      role="menuitemradio"
                      aria-checked={doc?.meta.gyroEnabled ? gyroCanvas === 'background' : activeCA === 'background'}
                    >
                      <div className="flex items-center gap-3">
                        <LayersIcon className="h-4 w-4" />
                        <div className="flex-1 text-left">
                          <div>背景</div>
                          <div className="text-xs text-muted-foreground">显示在时钟后面。</div>
                        </div>
                        {(doc?.meta.gyroEnabled ? gyroCanvas === 'background' : activeCA === 'background') && <Check className="h-4 w-4" />}
                      </div>
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => { doc?.meta.gyroEnabled ? pickGyroCanvas('floating') : setActiveCA('floating'); }}
                      className={`w-full justify-start text-left py-6 ${(doc?.meta.gyroEnabled ? gyroCanvas === 'floating' : activeCA === 'floating') ? 'border-primary/50' : ''}`}
                      role="menuitemradio"
                      aria-checked={doc?.meta.gyroEnabled ? gyroCanvas === 'floating' : activeCA === 'floating'}
                    >
                      <div className="flex items-center gap-3">
                        <LayersIcon className="h-4 w-4" />
                        <div className="flex-1 text-left">
                          <div>漂浮</div>
                          <div className="text-xs text-muted-foreground">显示在时钟前面。</div>
                        </div>
                        {(doc?.meta.gyroEnabled ? gyroCanvas === 'floating' : activeCA === 'floating') && <Check className="h-4 w-4" />}
                      </div>
                    </Button>
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {/* 面板开关：手机竖屏底栏已有“图层面板”、检查器在面板页签里，
            顶栏这组会和中间尺寸数字重叠，手机上藏掉、宽屏照常。 */}
        <div className="hidden sm:flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="caplay-plain-btn h-8 w-8 sm:h-10 sm:w-10 p-0"
            title={showLeft ? "隐藏左侧面板" : "显示左侧面板"}
            aria-label={showLeft ? "隐藏左侧面板" : "显示左侧面板"}
            onClick={() => toggleLeft?.()}
          >
            <PanelLeft className={`h-4 w-4 ${showLeft ? '' : 'opacity-50'}`} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="caplay-plain-btn h-8 w-8 sm:h-10 sm:w-10 p-0"
            title={showRight ? "隐藏右侧面板" : "显示右侧面板"}
            aria-label={showRight ? "隐藏右侧面板" : "显示右侧面板"}
            onClick={() => toggleRight?.()}
          >
            <PanelRight className={`h-4 w-4 ${showRight ? '' : 'opacity-50'}`} />
          </Button>
        </div>

        <div className="">
          <Button
            variant="ghost"
            size="icon"
            aria-label="切换主题"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="h-8 w-8 p-0"
          >
            {mounted && theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </Button>
        </div>
        {/* Settings button */}
        <div className="">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 p-0"
            aria-label="设置"
            data-tour-id="settings-button"
            onClick={() => setSettingsOpen(true)}
          >
            <Gear className="h-4 w-4" />
          </Button>
        </div>
        {/* 网页预览：进查看器的只看模式看锁屏效果，返回回到编辑页。
            跳之前先存盘（最多等 1.5 秒，和返回键同一套），预览看到的是最新改动。 */}
        <div className="">
          <Button
            variant="ghost"
            size="icon"
            className="caplay-plain-btn h-8 w-8 p-0"
            aria-label="网页预览"
            title="网页预览"
            onClick={async () => { try { await Promise.race([flushPersist(), new Promise((r) => setTimeout(r, 1500))]); } catch {} window.location.href = `/editor/${projectId}?view=1&from=editor`; }}
          >
            <Eye className="h-4 w-4" />
          </Button>
        </div>
        <ExportDialog />
      </div>

      {/* shortcuts modal */}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>键盘快捷键</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span>撤销</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Z</span>
            </div>
            <div className="flex items-center justify-between">
              <span>重做</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + Z</span>
            </div>
            <div className="flex items-center justify-between">
              <span>放大</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + +</span>
            </div>
            <div className="flex items-center justify-between">
              <span>缩小</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + -</span>
            </div>
            <div className="flex items-center justify-between">
              <span>居中显示</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + 0</span>
            </div>
            <div className="flex items-center justify-between">
              <span>导出</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + E</span>
            </div>
            <div className="flex items-center justify-between">
              <span>滚轮缩放</span>
              <span className="font-mono text-muted-foreground">Shift + 滚轮</span>
            </div>
            <div className="flex items-center justify-between">
              <span>平移画布</span>
              <span className="font-mono text-muted-foreground">中键点击 + 拖动</span>
            </div>
            <div className="flex items-center justify-between">
              <span>平移画布（备用）</span>
              <span className="font-mono text-muted-foreground">Shift + 拖动</span>
            </div>
            <div className="flex items-center justify-between">
              <span>切换左栏</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + L</span>
            </div>
            <div className="flex items-center justify-between">
              <span>切换右栏</span>
              <span className="font-mono text-muted-foreground">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + I</span>
            </div>
            <div className="flex items-center justify-between border-t pt-2 mt-2">
              <span className="font-medium">检查器输入</span>
            </div>
            <div className="flex items-center justify-between">
              <span>横向改值</span>
              <span className="font-mono text-muted-foreground">拖动</span>
            </div>
            <div className="flex items-center justify-between">
              <span>慢速改值</span>
              <span className="font-mono text-muted-foreground">Shift + 拖动</span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShortcutsOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 重命名 dialog */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>重命名项目</DialogTitle>
            <DialogDescription>更新项目名称。</DialogDescription>
          </DialogHeader>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') performRename();
              if (e.key === 'Escape') setRenameOpen(false);
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>取消</Button>
            <Button onClick={performRename} disabled={!name.trim()}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除 confirm */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除项目？</AlertDialogTitle>
            <AlertDialogDescription>
              这个操作无法撤销，将永久删除项目和它的编辑器数据。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={performDelete}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Settings panel */}
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        latestVersion={latestVersion}
        leftWidth={leftWidth}
        rightWidth={rightWidth}
        setLeftWidth={setLeftWidth}
        setRightWidth={setRightWidth}
        showLeft={showLeft}
        showRight={showRight}
      />
    </div>
  );
}
