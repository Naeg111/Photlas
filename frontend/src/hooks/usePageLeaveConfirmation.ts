import { useEffect } from 'react'

/**
 * Spec#162 3.6: 入力や送信の途中でタブを閉じる・再読み込みするときに、
 * ブラウザの「このページを離れますか？」の確認を出す。
 */
export function usePageLeaveConfirmation(isEnabled: boolean): void {
  useEffect(() => {
    if (!isEnabled) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // 古い Chrome・Safari は、preventDefault だけでは確認を出さない
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isEnabled])
}
