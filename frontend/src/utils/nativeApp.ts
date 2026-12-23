import { Capacitor } from '@capacitor/core'

/** Spec#163: アプリ（Capacitor で包んだもの）の中で動いているか。Web なら false */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

/** Spec#163: 動いている場所。計測やエラーの記録で、アプリと Web を見分けるのに使う */
export function getAppPlatform(): string {
  return Capacitor.getPlatform()
}
