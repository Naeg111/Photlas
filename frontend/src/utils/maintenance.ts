import { isNativeApp } from './nativeApp'

/** Spec#163: メンテナンス中のときに、サーバーが 503 と一緒に返すエラーコード */
export const MAINTENANCE_CODE = 'MAINTENANCE'

/** メンテナンス中と分かったことを、メンテナンス中の画面（AppStartupGate）に知らせるイベントの名前 */
export const MAINTENANCE_DETECTED_EVENT = 'photlas-maintenance-detected'

/**
 * Spec#163: エラーコードがメンテナンス中のものなら、メンテナンス中の画面を出す。
 * Web では、CloudFront がページごとメンテナンス中の画面に差し替えるので、何もしない。
 */
export function notifyIfMaintenance(code: string | undefined): void {
  if (code !== MAINTENANCE_CODE || !isNativeApp()) return
  window.dispatchEvent(new Event(MAINTENANCE_DETECTED_EVENT))
}
