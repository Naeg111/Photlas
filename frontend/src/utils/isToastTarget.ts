/**
 * 押されたのがメッセージ（トースト）かどうか。
 *
 * Spec#161: メッセージはダイアログの手前に出るが、ダイアログの中にはない。そのままでは「外側を押した」と
 * みなされて閉じてしまうため、ダイアログ・メニュー・ライトボックスの onInteractOutside で見分けるのに使う
 */
export function isToastTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-sonner-toaster]') !== null
}
