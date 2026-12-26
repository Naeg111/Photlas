import type { CapacitorConfig } from '@capacitor/cli'
import { DEFAULT_APP_BUILD_MODE, findAppBuild } from './src/config/appBuild'

// 開発用にしたいときだけ PHOTLAS_APP_BUILD=app-dev を付ける（付け忘れたときに本番用になるように）
const mode = process.env.PHOTLAS_APP_BUILD ?? DEFAULT_APP_BUILD_MODE
const appBuild = findAppBuild(mode)
if (!appBuild) throw new Error(`アプリ用のビルドの名前が正しくありません: ${mode}`)

/**
 * Spec#163: アプリの設定。
 * 外部のページをアプリの中で開かないよう、`server.url` と `server.allowNavigation` は設定しない。
 */
const config: CapacitorConfig = {
  appId: 'jp.photlas.app',
  appName: 'Photlas',
  webDir: 'dist-app',
  backgroundColor: '#000000',
  // 本番用では、画面側とのやり取り（通行証を含む）を端末のログに出さない
  loggingBehavior: appBuild.isDevelopment ? 'debug' : 'none',
  ios: {
    webContentsDebuggingEnabled: appBuild.isDevelopment,
  },
  android: {
    webContentsDebuggingEnabled: appBuild.isDevelopment,
  },
  plugins: {
    // 画面の最初の描画が終わってから、画面側が消す（src/native/nativeSplash.ts）
    SplashScreen: { launchAutoHide: false, launchFadeOutDuration: 0 },
    // キーボードが出たら画面を縮め、入力欄が隠れないようにする
    Keyboard: { resize: 'native' },
    // 画面は明るい色しかないので、端末がダークモードでも、時計などの文字を黒くする
    SystemBars: { style: 'LIGHT' },
    PhotlasAuth: { apiUrl: appBuild.apiUrl },
  },
}

export default config
