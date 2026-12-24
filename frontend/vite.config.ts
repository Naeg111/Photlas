import { defineConfig, loadEnv, type PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { visualizer } from 'rollup-plugin-visualizer'
import {
  PHOTO_CACHE_URL_PATTERN,
  PHOTO_CACHE_NAME,
  PHOTO_CACHE_MAX_ENTRIES,
  PHOTO_CACHE_MAX_AGE_SECONDS,
  PHOTO_CACHEABLE_STATUSES,
  NAVIGATE_FALLBACK_DENYLIST,
} from './src/config/serviceWorkerCache'
import { findAppBuild, type AppBuild } from './src/config/appBuild'
import { injectAppCsp } from './src/config/appCsp'
import { APP_MAPBOX_TOKEN_NAME, resolveAppMapboxToken } from './src/config/appMapboxToken'
import { injectSiteNoindex } from './src/utils/siteNoindex'

/** Spec#129: Service Worker による写真画像キャッシュ（Web だけ） */
function photoCachePlugin(): PluginOption {
  return VitePWA({
    registerType: 'autoUpdate',
    injectRegister: 'auto',
    devOptions: { enabled: false },
    manifest: false,
    workbox: {
      skipWaiting: true,
      clientsClaim: true,
      cleanupOutdatedCaches: true,
      navigateFallback: '/index.html',
      // Spec#99: /api/* への navigation を SW が乗っ取ると OAuth 認可エンドポイントが
      // 404 化するため除外。詳細は serviceWorkerCache.ts の NAVIGATE_FALLBACK_DENYLIST 参照。
      navigateFallbackDenylist: [...NAVIGATE_FALLBACK_DENYLIST],
      runtimeCaching: [
        {
          urlPattern: PHOTO_CACHE_URL_PATTERN,
          handler: 'CacheFirst',
          options: {
            cacheName: PHOTO_CACHE_NAME,
            expiration: {
              maxEntries: PHOTO_CACHE_MAX_ENTRIES,
              maxAgeSeconds: PHOTO_CACHE_MAX_AGE_SECONDS,
              purgeOnQuotaError: true,
            },
            cacheableResponse: { statuses: [...PHOTO_CACHEABLE_STATUSES] },
          },
        },
      ],
    },
  })
}

/**
 * Spec#130: ローカル計測用。dist/stats.html にバンドル内訳を可視化したレポートを生成。
 * CI や本番デプロイには含めず、ローカルでの効果計測時のみ参照する。
 */
function bundleReportPlugin(): PluginOption {
  // rollup-plugin-visualizer の rollup 型が Vite 同梱の rollup と異なるため PluginOption にキャスト
  return visualizer({ filename: 'dist/stats.html', gzipSize: true, brotliSize: true }) as PluginOption
}

/** Spec#163: アプリに同梱する index.html に CSP を入れる。ほかのプラグインが書き足し終わったあとに行う */
function appCspPlugin(appBuild: AppBuild): PluginOption {
  return {
    name: 'inject-app-csp',
    transformIndexHtml: {
      order: 'post',
      handler: (html: string) => injectAppCsp(html, appBuild),
    },
  }
}

/** Spec#163: アプリの画面に埋め込む値。Web 用の環境変数（VITE_...）の値は使わず、アプリ用の値に置き換える */
function defineAppValues(mode: string, appBuild: AppBuild): Record<string, string> {
  const appMapboxToken = loadEnv(mode, process.cwd(), APP_MAPBOX_TOKEN_NAME)[APP_MAPBOX_TOKEN_NAME]
  return {
    'import.meta.env.VITE_API_URL': JSON.stringify(appBuild.apiUrl),
    // Google・LINE・Apple のログインは、アプリではいつも使えるようにする
    'import.meta.env.VITE_OAUTH_ENABLED': JSON.stringify('true'),
    'import.meta.env.VITE_MAPBOX_ACCESS_TOKEN': JSON.stringify(resolveAppMapboxToken(appMapboxToken, appBuild)),
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Spec#163: アプリ用のモード（app・app-dev）なら、その設定が入る。Web なら undefined
  const appBuild = findAppBuild(mode)

  return {
    plugins: [
      react(),
      // Spec#143: staging ビルド (VITE_NOINDEX_SITE=true) のときだけ index.html へ
      // サイト全体 noindex メタを静的注入する（本番ビルドには注入しない）。
      {
        name: 'inject-staging-noindex',
        transformIndexHtml(html: string) {
          return injectSiteNoindex(html, process.env.VITE_NOINDEX_SITE === 'true')
        },
      },
      // Spec#163: アプリはファイルを同梱しているので、Service Worker は使わない
      appBuild ? appCspPlugin(appBuild) : [photoCachePlugin(), bundleReportPlugin()],
    ],
    define: appBuild && defineAppValues(mode, appBuild),
    build: {
      outDir: appBuild ? 'dist-app' : 'dist',
      rollupOptions: {
        output: {
          // Spec#130: 更新頻度が低い主要ライブラリを独立 chunk に分離してブラウザキャッシュを効かせる。
          // アプリコードの更新があっても下記 chunk は変わらず再ダウンロード不要になる。
          manualChunks: {
            mapbox: ['mapbox-gl', 'react-map-gl'],
            i18n: ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
            motion: ['motion'],
            sentry: ['@sentry/react'],
          },
        },
      },
    },
    resolve: {
      alias: {
        'react-map-gl': 'react-map-gl/mapbox',
      },
    },
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
  }
})
