import * as Sentry from '@sentry/react'
import { version } from '../../package.json'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN

/**
 * Sentry初期化
 * VITE_SENTRY_DSNが未設定の場合は何もしない
 */
export async function initSentry(): Promise<void> {
  if (!SENTRY_DSN) return

  const options = {
    dsn: SENTRY_DSN,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1,
    beforeBreadcrumb: dropRecordingBreadcrumb,
  }
  if (isNativeApp()) {
    await initAppSentry(options)
  } else {
    Sentry.init(options)
  }
}

/**
 * 位置の記録まわりの操作（Spec#164。「記録」ボタンを押した、など）と、地図の通信（Spec#165）は、エラーの記録に付けない。
 * いつ・どこに出かけていたかが、外に送られないようにするため。
 */
function dropRecordingBreadcrumb(breadcrumb: Sentry.Breadcrumb, hint?: Sentry.BreadcrumbHint): Sentry.Breadcrumb | null {
  const target: unknown = hint?.event?.target
  const isRecordingAction = target instanceof Element && target.closest('[data-recording]') !== null
  return isRecordingAction || isMapRequest(breadcrumb.data?.url) ? null : breadcrumb
}

/** 地図の通信の URL には、表示した場所が入っている */
function isMapRequest(url: unknown): boolean {
  if (typeof url !== 'string' || !URL.canParse(url)) return false
  const { hostname } = new URL(url)
  return hostname === 'mapbox.com' || hostname.endsWith('.mapbox.com')
}

/**
 * Spec#163: アプリでは、ネイティブ部分の故障（クラッシュ）も取れる SDK を使う。
 * 画面の録画・スクリーンショット・画面構成の添付は、初期値のまま（オフ）にする。
 */
async function initAppSentry(options: Parameters<typeof Sentry.init>[0]): Promise<void> {
  // Web では要らないので、アプリのときだけ読み込む
  const SentryCapacitor = await import('@sentry/capacitor')
  SentryCapacitor.init({
    ...options,
    environment: `${options.environment}-${getAppPlatform()}`,
    release: `photlas@${version}`,
  }, Sentry.init)
}
