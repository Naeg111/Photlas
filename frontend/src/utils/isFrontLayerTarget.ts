/** ダイアログより手前に出るが、ダイアログの中にはない表示。順に、メッセージ（トースト）・縦向きを促す案内・アプリのお知らせ */
const FRONT_LAYER_SELECTOR = '[data-sonner-toaster], [data-rotate-to-portrait-overlay], [data-app-notice]'

/**
 * 押されたのが、ダイアログより手前に出る表示（メッセージ・縦向きを促す案内・アプリのお知らせ）かどうか。
 *
 * そのままでは「ダイアログの外側を押した」とみなされて閉じてしまうため、ダイアログ・メニュー・
 * ライトボックスの onInteractOutside で見分けるのに使う（メッセージは Spec#161）
 */
export function isFrontLayerTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(FRONT_LAYER_SELECTOR) !== null
}
