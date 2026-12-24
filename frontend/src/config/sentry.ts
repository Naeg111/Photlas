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
  }
  if (isNativeApp()) {
    await initAppSentry(options)
  } else {
    Sentry.init(options)
  }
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
