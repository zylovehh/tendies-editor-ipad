import type React from "react"
import type { Metadata, Viewport } from "next"
import { Source_Sans_3 } from "next/font/google"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { Favicon } from "@/components/favicon"
import { PostHogProvider } from "@/components/posthog-provider"

const sourceSans = Source_Sans_3({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-source-sans",
  weight: ["400", "600"],
})

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: "CAPlayground - CA Wallpaper Editor",
  description: "Create beautiful animated wallpapers for iOS and iPadOS on any desktop computer",
  verification: {
    google: "5CfgPBQMN4wnoC3Va9OnlfALRYaoLEekJkqMkGKLXOc",
  },
  openGraph: {
    title: "CAPlayground - CA Wallpaper Editor",
    description: "Create beautiful animated wallpapers for iOS and iPadOS on any desktop computer",
    type: "website",
    images: [
      { url: "/icon-light.png", alt: "CAPlayground icon (light)" },
      { url: "/icon-dark.png", alt: "CAPlayground icon (dark)" },
    ],
  },
  icons: {
    icon: [
      { url: "/icon-light.png", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark.png", media: "(prefers-color-scheme: dark)" },
    ],
    apple: [
      { url: "/icon-light.png", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark.png", media: "(prefers-color-scheme: dark)" },
    ],
    shortcut: [
      { url: "/icon-light.png", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark.png", media: "(prefers-color-scheme: dark)" },
    ],
  },
}

// 顶栏贴状态栏的根因：没有 viewport-fit=cover 时，
// WKWebView 里 env(safe-area-inset-top) 恒为 0，菜单栏的 max(8px, env(...))
// 只给 8px，顶栏就顶到状态栏下面、按钮被系统时间/信号挡住。
// 加上 viewportFit: "cover"，env() 才会返回真正的刘海/灵动岛高度，顶栏落到状态栏下面。
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={`${sourceSans.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased min-h-screen bg-background text-foreground">
        <PostHogProvider>
          <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} disableTransitionOnChange>
            <Favicon />
            {children}
          </ThemeProvider>
        </PostHogProvider>
      </body>
    </html>
  )
}
