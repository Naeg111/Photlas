/**
 * Spec#163: アプリ用ビルドの設定。
 *
 * `vite.config.ts`（画面のビルド）と `capacitor.config.ts`（ネイティブ側の設定）の両方から読む。
 * API の呼び先を1か所で決めて、画面側とネイティブ側で食い違わないようにするため。
 */

export interface AppBuild {
  /** API の呼び先。画面側の VITE_API_URL と、ネイティブ側のログインの通信・戻り先で使う。本番用は WEB_ORIGIN と同じにする */
  apiUrl: string
  /** 開発用か。WebView の中身を調べる機能や、ローカルへの http は開発用だけで許す */
  isDevelopment: boolean
}

/** キーは Vite のモード名（`vite build --mode app` の app） */
const APP_BUILDS: Readonly<Record<string, AppBuild>> = {
  app: { apiUrl: 'https://photlas.jp', isDevelopment: false },
  'app-dev': { apiUrl: 'http://localhost:8080', isDevelopment: true },
}

export const DEFAULT_APP_BUILD_MODE = 'app'

/** アプリ用のモードならその設定を、Web 用のモードなら undefined を返す。 */
export function findAppBuild(mode: string): AppBuild | undefined {
  return Object.hasOwn(APP_BUILDS, mode) ? APP_BUILDS[mode] : undefined
}
