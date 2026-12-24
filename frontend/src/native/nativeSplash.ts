import { SplashScreen } from '@capacitor/splash-screen'
import { isNativeApp } from '../utils/nativeApp'

/**
 * Spec#163: OS が起動直後に出す静止画を消し、画面側のスプラッシュにつなぐ。
 * 消すのが早いと黒い画面が一瞬見えるので、画面側の最初の描画が出てから（描画の機会を2回待って）消す。
 */
export function hideNativeSplashAfterPaint(): void {
  if (!isNativeApp()) return
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      SplashScreen.hide().catch(() => {})
    })
  })
}
